# 音乐库 SQLite 迁移实施计划

> 日期：2026-11-28  
> 状态：Host SQLite 后端已实施并通过自动化验证；Renderer 集成等待 KEM 桥接能力。  
> 范围：KEM 本地播放器 active 版本；`legacy/window-player` 不在本期改造范围。

## 1. 目标

将音乐库的文件身份、元数据缓存、曲库顺序和播放器设置迁移到 SQLite，保持现有播放、歌词、托盘和专辑功能正常，并建立清晰的 Host Repository / Service 与 Renderer Client Store 边界。

约束：

- 不引入额外数据库服务。
- Renderer 不直接访问 SQLite 或 Node API。
- 不修改、移动或删除用户音乐文件。
- 不重构无关模块。
- 优先复用现有 `better-sqlite3`、`music-metadata`、Svelte 5 和 Node 测试栈。

## 2. 审查时基线

- Active 曲库仅存在 `src/player-store.ts` 的内存 store 中。
- 目录导入由 Renderer `File[]` 触发，使用 `music-metadata.parseBlob` 解析并创建 Blob URL。
- Host 入口 `host.mjs` 为空，没有数据库或文件系统服务。
- 现有 `ContributionBridge` 只提供窗口、菜单、字幕和动作能力。
- `better-sqlite3` 已在工作区依赖中声明，但尚未接入源码。
- 当前没有旧数据库、LocalStorage 或 IndexedDB 曲库数据。
- Legacy 播放器同样只有内存曲库，不参与根项目构建。

## 3. P0 KEM Host 能力验证结果

已完成源码核对、真实临时目录导入和构建产物加载验证：

- Host `ctx.provide('localPlayerLibrary', ...)` 可注册服务，但 Host 与 Renderer 使用独立 Cordis 树；当前 KEM 没有通用 Host-to-Renderer RPC，Renderer 不能直接注入该服务。
- `ctx.baseUrl` 为 `file:` URL 时可推导用户数据目录；该 API 仍是实验能力，Host 也接受可选的 `dataDir` 配置。
- 当前没有目录选择器桥接返回绝对路径，Renderer 的 `File[]` 也不包含可用于 Host 扫描的绝对路径。
- 当前没有受控的本地媒体 URL、协议或文件句柄桥接，无法仅凭 SQLite 记录在重启后重新播放。
- `better-sqlite3` 已作为 Host external 打包；Node 环境下可正常打开数据库。真实 KEM/Electron 进程中的依赖解析和原生 ABI 仍需发布环境验证。

结论：Host 后端可独立实施，但“Renderer 加载 SQLite 曲库并重启续播”仍被平台桥接阻塞。在桥接可用前，不应伪造跨树 RPC 或把 Node API 暴露给 Renderer。

## 4. 目标架构

```text
Renderer（待 KEM 桥接）
  PlayerMain / PlayerFooter
    -> Library Client Store
    -> Typed Library Service RPC
           ╎ 当前 KEM 尚无可用的通用通道
KEM Host（已实施）
  localPlayerLibrary facade
    -> LocalLibraryService
       Scan / Metadata / LRC / Settings
    -> LibraryRepository
    -> better-sqlite3
```

职责：

- Repository：SQL、prepared statements、行映射。
- Service：事务、扫描调度、取消、错误转换、进度事件。
- Client Store：加载、错误、进度和持久化 DTO。
- `player-store`：继续负责音频元素、Blob URL 和播放运行时状态。

## 5. SQLite Schema v1

### 表

- `library_sources`：音乐根目录、显示路径、排序。
- `tracks`：路径身份、文件指纹、元数据缓存、封面缓存、状态。
- `artists`：结构化艺术家。
- `albums`：规范化专辑标题。
- `track_artists`：多艺术家关系。
- `playlists`：内置曲库及可选命名播放列表。
- `playlist_items`：持久化播放顺序。
- `settings`：音量、淡入淡出、取消静音恢复值。

### 关键约束

- `tracks.path_key UNIQUE`，由 Host 规范化真实路径。
- `tracks.source_id` 外键指向 `library_sources`。
- `tracks.album_id` 外键指向 `albums`，删除专辑时置空。
- `track_artists` 使用复合主键和位置唯一约束。
- `playlist_items` 主键为 `(playlist_id, position)`。
- 外键级联只操作数据库行，绝不触发文件系统删除。
- 文件缺失使用 `status='missing'`，不自动物理删除记录。

### 索引

- `tracks(source_id, relative_path)`
- `tracks(album_id)`
- `tracks(status)`
- `track_artists(artist_id, track_id)`
- `playlist_items(track_id)`

### 持久化边界

持久化：路径、文件指纹、元数据缓存、曲库顺序、设置、可选封面缓存。

重算或运行时状态：Blob URL、播放状态、专辑分组、当前歌词、Host boot 信息、错误和视口状态。默认不持久化播放历史，不自动恢复播放。

## 6. 数据访问契约

`src/shared/library-protocol.ts` 已定义以下 Host 契约：

- `listTracks()`：返回持久化曲目摘要。
- `getTrack(id)`：返回摘要、base64 封面和已解析的同名 LRC 歌词。
- `addSource(rootPath)`：返回任务 ID 与 Promise，要求绝对目录路径。
- `cancelImport(jobId)`：中止扫描或后续批次，已提交批次保留。
- `onProgress(listener)`：订阅 scanning/metadata/writing/finalizing/done 进度。
- `getSettings()` / `updateSettings(patch)`：读写音量、淡入淡出和取消静音恢复值。

协议暂不包含 `getLyrics()`（已合并到 `getTrack()`）或 `openMedia()`（KEM 尚无媒体桥接）。Host 通过 `localPlayerLibrary` 提供绑定后的 facade；未来 RPC 适配器应复用该契约，不改变 Repository。

## 7. 数据库生命周期与性能

- SQLite 仅由 Host 加载。
- 每个 Host 进程使用一个串行写连接。
- 启用 `foreign_keys=ON`、WAL、`synchronous=NORMAL`、`busy_timeout=5000`。
- 使用 `PRAGMA user_version` 做 Schema Migration。
- Migration 逐版本事务执行；当前仅有 v1 初始化，拒绝打开更高版本数据库。未来版本升级前必须实现备份。
- 元数据解析并发默认限制为 3，可通过 Host 配置调整。
- 每 100 首一个事务，批次之间通过 `setImmediate` 让出事件循环。
- 当前进度按批次与扫描文件事件发送，尚未做 200ms 合并。
- Host 停用时先取消并等待在途导入结束，再关闭 SQLite 连接。
- 若同步 SQL 仍阻塞，再将唯一连接迁入 Host `worker_threads`。

## 8. 旧数据迁移方案

当前没有可转换的旧数据库。本期采用：

1. 初始化 SQLite v1。
2. 用户重新授权音乐目录。
3. Host 只读扫描并幂等重建索引。
4. 校验外键、完整性和数量。
5. Renderer 从 SQLite DTO 恢复曲库并重新创建媒体 URL（等待 KEM RPC 与媒体桥接）。

可选兼容：若必须保留升级瞬间的内存曲库，由旧版进程额外导出相对路径和元数据快照；该能力不是 SQLite 迁移的前提。

失败恢复：

- 单批失败回滚该批。
- 进程中断后重新扫描，通过路径唯一键恢复。
- Schema 升级失败保留备份并拒绝启动新版本。
- 迁移前后对音乐文件和 LRC 生成路径、大小、mtime 和 SHA-256 清单，差异必须为 0。

## 9. 文件修改边界

### 已新增

- `src/shared/library-protocol.ts`
- `host/database/connection.ts`
- `host/database/migrations.ts`
- `host/database/repository.ts`
- `host/library/paths.ts`
- `host/library/lrc.ts`
- `host/library/metadata.ts`
- `host/library/scanner.ts`
- `host/library/service.ts`
- `host/index.ts`
- `vite.host.config.ts`、`tsconfig.host.json`
- `tests/library-repository.test.mjs`
- `tests/library-scanner.test.mjs`
- `tests/host-bundle.test.mjs`

### 已修改

- `host.mjs`：转发到 `host-dist/host.mjs`。
- `package.json`、`pnpm-lock.yaml`：Host 构建/检查/测试脚本、发布文件与 Node 类型依赖。
- `.gitignore`：忽略 `host-dist/`。
- `tests/client-bundle.test.mjs`：校验 Host 发布文件与客户端导入图。
- `README.md`：记录 Host 后端、构建产物和平台限制。

### 待 KEM 桥接后实施

- `src/sdk/library.ts`
- `src/library-store.ts`
- `src/client.ts`、`src/player-store.ts`
- `src/PlayerMain.svelte`、`src/PlayerFooter.svelte`

## 10. 并行实施任务

| 任务 | 文件边界 | 状态 / 依赖 |
| --- | --- | --- |
| A. P0 Host spike | 源码核对、临时 SQLite、Host bundle 加载 | 已完成；Renderer 能力确认被 KEM 阻塞 |
| B. 协议与 Schema | `library-protocol.ts`、migrations、Schema 测试 | 已完成 |
| C. Repository 与扫描 | `host/database`、`host/library`、集成测试 | 已完成 |
| D. Renderer 数据层 | `sdk/library.ts`、`library-store.ts`、`player-store.ts` | 待 KEM Host-to-Renderer RPC |
| E. UI 集成 | `PlayerMain.svelte`、`PlayerFooter.svelte` | 待 D 与目录/媒体桥接 |
| F. Host 打包与发布 | `host.mjs`、构建配置、`package.json` | 已完成；Electron ABI 待真实运行时验证 |
| G. 全量验证与文档 | 测试、README、验收记录 | Host 范围已完成；端到端验收待 D/E |

冲突规则：

- 协议先冻结，其他任务不自行改 DTO。
- 只有一个任务修改 `player-store.ts`。
- 只有一个任务修改 `package.json`、锁文件和构建配置。
- UI 任务不直接访问 SQLite 或 Repository。
- 现有未提交改动先确认归属，禁止并行覆盖。

## 11. 测试矩阵

### 单元

- 路径规范化和大小写。
- 重复导入、移动文件、指纹变化。
- 空标签、坏元数据、NaN/负时长、无封面。
- LRC 缺失、损坏、超大文件。
- Schema 约束、级联和 Migration。

### 集成

- 真实临时目录 + SQLite。
- 导入、更新、缺失、删除数据库记录。
- 批次中断、锁超时、损坏、重启。
- N → N+1 Migration 和重复执行幂等。
- 音乐文件只读 manifest 校验。

### E2E / 真实 Host

- 授权目录、扫描取消、进度显示。
- 冷启动恢复、播放、歌词、托盘。
- 多窗口并发和 Host boot 切换。
- 1000 首 fixture 曲目性能与内存观察。

### 当前已自动化

- 真实临时 WAV/LRC 目录扫描、元数据回退、歌词配对与重复导入幂等。
- 文件缺失仅修改数据库状态。
- 导入取消保留已提交批次，关闭并重开数据库后可幂等恢复。
- 音乐文件与 LRC 导入前后 SHA-256 manifest 完全一致。
- Schema 外键、内置曲库、设置持久化、级联和更高版本拒绝。
- 构建后的 `host.mjs` 初始化数据库并提供 `localPlayerLibrary`。
- 客户端导入图不包含 SQLite 或 Node 内建模块；发布包包含 Host 产物。
- 现有播放、队列、专辑、淡入淡出、Host boot 与桌面资源回收回归。

## 12. 验收标准

### Host 后端

- [x] `pnpm run check`、`pnpm test`、`pnpm run build` 通过。
- [x] 客户端导入图不包含 `better-sqlite3`、`node:sqlite` 或 Node 内建模块。
- [x] 重复导入幂等，不产生重复记录。
- [x] 文件缺失标记不可用，不自动删除。
- [x] `foreign_key_check` 无异常，`integrity_check=ok`。
- [x] Migration 重复执行幂等。
- [x] 导入取消后已提交批次保留，重新打开数据库可恢复。
- [x] 音乐文件和 LRC 的导入前后 manifest 差异为 0。
- [x] 现有播放、切歌、淡入淡出、音量、歌词、托盘和专辑视图自动化回归通过。
- [x] 不自动恢复播放，不持久化 Blob URL，不引入额外数据库服务。
- [ ] 1000 首真实曲目下 Host 事件循环延迟与内存占用达到预算。

### Renderer 端到端（待 KEM 桥接）

- [ ] 用户授权目录并把绝对路径传给 Host。
- [ ] Renderer 通过正式 RPC 读取 SQLite 曲库、进度和错误。
- [ ] 冷启动后曲库恢复，无需重新选择文件夹即可播放。
- [ ] KEM/Electron 实际进程加载 `better-sqlite3`，原生 ABI 与发布包解析正常。
- [ ] 目录取消、缺失文件、冷启动播放、歌词、托盘和多窗口真实环境验收。

## 13. 当前风险

- KEM 没有通用 Host-to-Renderer RPC、绝对路径目录选择和媒体重开桥接，端到端迁移无法仅靠本插件完成。
- `ctx.baseUrl` 推导数据目录依赖实验 API；目标 KEM 版本若不提供 `file:` URL，Host 启动会失败并需要显式数据目录。
- `better-sqlite3` 的本地插件分发和 Electron ABI 尚未在真实 KEM 进程中确证。
- 同步 SQLite 可能阻塞 Host 事件循环；大批量导入尚未做真实性能测试。
- 路径去重会改变当前重复导入行为。
- 专辑按标题分组可能合并同名不同艺术家专辑。
- Active 与 Legacy 的 LRC 语义不同。
- 工作区存在并行未提交改动；Renderer 集成前必须重新确认文件边界。
