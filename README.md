# KEM 本地播放器

这是一个 KEM API v1 客户端插件。它用 Svelte 5 写界面，在 KEM 的 Renderer 里与宿主共享同一个 Cordis 树、同一份 Svelte 运行时和同一个 document，因此导航页与底栏可以直接共享模块状态——不需要 iframe，也没有跨帧消息。

| 贡献 | 位置 | 说明 |
| --- | --- | --- |
| 导航页 | `src/client/features/library/PlayerMain.svelte` | 曲库列表、播放控制、进度与音量 |
| 底栏 | `src/client/features/player/PlayerFooter.svelte` | 常驻主界面底部，切页不中断播放 |
| 托盘 | `src/index.ts` | 托盘菜单控制播放 |
| 状态 | `src/client/state/player-store.ts` | 每次激活创建独立 store，由该实例的导航页与底栏共同订阅 |
| Host 曲库 | `host/index.ts` | SQLite、目录扫描、元数据与设置服务 |

## 源码结构

```text
src/
├── index.ts                   # 插件入口：apply(ctx) 装配贡献与服务
├── client/
│   ├── index.ts               # 客户端门面：入口只从这里导入
│   ├── components/ui/         # 跨 Feature 复用的基础组件（Icon、PlayingIndicator）
│   ├── features/
│   │   ├── library/           # 曲库页：列表、搜索、专辑、列定义与选择逻辑
│   │   ├── music-directories/ # 音乐目录管理与拖放导入
│   │   └── player/            # 底栏传输控制与播放队列弹层
│   ├── core/                  # 播放内核：PlayerService、WebAudio 引擎、.lrc 配对
│   ├── services/              # 对外 Cordis 服务与宿主适配（player/lyrics/librarySource/…）
│   ├── state/                 # 视图作用域：player-store 与 PlayerScope
│   ├── utils/                 # 无状态工具：时间格式化、宿主设置投影
│   └── assets/                # index.css、tailwind.css、themes
└── shared/                    # Host 与 Client 共同编译的协议与纯函数
```

依赖方向单向向下：`index.ts → features → state → services → core → utils → shared`，
`shared/` 不依赖任何渲染层模块，Host 与 Client 都能编译它。

## 旧版窗口播放器

[旧版 SvelteKit 项目](./legacy/window-player/README.md) 保留了基于 `dist/index.html` 的窗口实现，包括专辑视图、标签与封面读取、列表排序及对应测试。它不参与根目录的客户端插件构建；如需开发旧版，请在 `legacy/window-player/` 内安装依赖并运行该目录 README 中的命令。

## 本地开发

使用 Node.js 24 和 `package.json` 指定的 pnpm 版本，在项目根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 先构建 Host，再以 watch 模式重建 `dist/client.js` 和 `dist/chunks/`。Host 源码改动后需重新运行 `pnpm run build:host`。用 `pnpm pack`（或 `npm pack`）打出 `.tgz`，然后在支持原生 ESM 插件的 KEM 中用「插件 → 导入本地插件」导入。

| 要修改的内容 | 文件 |
| --- | --- |
| 导航页 | `src/client/features/library/PlayerMain.svelte` |
| 底栏 | `src/client/features/player/PlayerFooter.svelte` |
| 播放状态与曲库 | `src/client/state/player-store.ts`、`src/client/core/player-service.ts` |
| 歌词解析、同步与 UI | 独立仓库 [kem-local-player-lyrics](https://github.com/kino14910/kem-local-player-lyrics) |
| 插件标识、市场标题、标签及入口 | `manifest.json`；设置项在 `config.json` |
| 贡献注册与桌面能力 | `src/index.ts` |
| KEM Host 端逻辑 | `host/`；`host.mjs` 转发构建产物 |
| SQLite Schema 与迁移 | `host/database/` |
| 目录扫描、元数据与导入服务 | `host/library/` |

## 构建契约

`pnpm run build` 直接用 Vite 生成原生 ESM。`package.json` 只保留标准 npm 字段，并用 `kem` 引用两个静态文档：

```json
{
  "files": ["dist/", "host.mjs", "host-dist/", "manifest.json", "config.json"],
  "kem": {
    "manifest": "./manifest.json",
    "configuration": "./config.json"
  }
}
```

`manifest.json` 声明身份与运行时入口：

```json
{
  "id": "local-player",
  "apiVersion": 1,
  "host": "./host.mjs",
  "client": {
    "root": "./dist",
    "entry": "./client.js",
    "label": "本地播放器"
  }
}
```

- `manifest.json` 的 `category` 使用 KEM 固定分类枚举（本插件为 `media`）；`tags` 是小写 kebab-case 自由标签。二者参与市场搜索（如 `@category:"media" lyrics`），列表默认只展示分类；缺失分类会被迁移为 `other`。
- `manifest.json` 的 `client.root` 相对于 npm 包根目录；`client.entry` 相对于该发布根目录，不包含 `dist/` 前缀。`host` 相对于包根目录，留在客户端发布根目录之外。
- `host.mjs` 默认导出 `host-dist/host.mjs` 中的 Cordis 插件。Host 使用独立 SSR 构建，通过运行时内置的 `node:sqlite` 访问 SQLite。发布包包含 `host.mjs` 和整个 `host-dist/`。
- `dist/client.js` 默认导出 Cordis 插件，并通过相对路径静态导入 `./chunks/player-state-<hash>.js`。导航页、底栏与桌面控制共享该 chunk 中的同一个播放器 store。导入或分发时保留整个 `dist/` 目录结构。
- KEM 提供共享的 Svelte 客户端运行时。本产物实际使用的裸导入是 `svelte`、`svelte/internal/client`、`svelte/internal/disclose-version` 和 `svelte/store`。`svelte/reactivity` 也是宿主支持的入口，但目前没有用到。没有额外的裸导入或插件依赖，因此省略 `requires`。
- 组件样式仍由 Svelte 注入（`css: 'injected'`）。`dist/` 只包含客户端 JS 模块；构建会检查入口、分块和外部依赖，并将全部客户端模块限制在 4 MiB 以内。

## 与 KEM 运行时配合

- 「淡入淡出」由 KEM 设置页自动生成的 `local-player.fade` 开关控制，启用时切歌、暂停与继续播放会平滑过渡音量；设置由 Host 持久化，并通过快照同步到常驻底栏。
- 「导入后自动播放」由 `local-player.autoPlayOnImport` 开关控制，默认关闭：导入音乐目录只扫描并填充曲库，不打断当前播放，也不会把播放器切到新曲目上。开启后仅在播放器空闲（无播放会话）时播放本次导入的第一首；正在播放、缓冲、暂停、停止或出错的曲目属于用户自身状态，导入不会重播或恢复它，重复的导入事件也不会叠加启动。设置由 Host 持久化并随快照同步，缺失或非法值回退为关闭。
- 导航页与底栏都接收 KEM 传入的 `snapshot`（含 `bootId`、`revision`）。`bootId` 变化表示 Host 已重启，插件会暂停播放、回收旧 `blob:` URL 并清空曲库，保留音量。
- KEM 通过 revision/SSE 把其他窗口的启停同步到当前窗口。停用、升级或卸载会释放 Fiber，音频、ObjectURL、托盘菜单和浮窗随 `ctx.effect` 一起回收。
- 「重载 Host」会重新加载窗口，插件按新 bundle 重新激活，内存态回到初始值。
- 每个窗口拥有自己的 Cordis Context 和 bundle 实例，播放状态不跨窗口共享；需要跨窗口时应在 Host 侧持久化。

## Player API 服务

插件激活时把播放器注册为 Cordis 服务 `player`，其他客户端插件用 `inject: ['player']` 取得只读快照、
`PlaybackClock`、事件订阅以及受能力门控的播放/队列操作；服务随 `local-player` 的 Fiber 一起注册与撤销。
公开类型在 `packages/plugin-api/src/player.ts`，实现见 `src/client/services/player-api.ts`，消费者示例见
`examples/player-consumer/client.ts`。接口、时钟语义、事件与生命周期见
[`docs/player-api.md`](./docs/player-api.md)。

## 歌词服务（Lyrics API）

同一 Fiber 还注册 `lyrics` 与 `librarySource`：前者管理歌词 Provider（优先级、顺序查询、超时、
按修订号失效的内存缓存、并发去重），后者在授权曲库内提供 `audio:<trackId>` /
`lyrics-sidecar:<trackId>` 句柄的分块读取。导入目录时会在同目录按同名 basename 配对 `.lrc`，
但不在播放器内解析；歌词由独立仓库的 `local-lyrics` 插件注册 Provider，播放器本身不再解析或展示歌词。
类型见 `packages/plugin-api/src/providers.ts`，消费者示例见
`examples/lyrics-consumer/client.ts`，完整说明见 [`docs/lyrics-api.md`](./docs/lyrics-api.md)。

## 独立歌词插件

歌词插件已拆分为独立仓库 [kem-local-player-lyrics](https://github.com/kino14910/kem-local-player-lyrics)
（`manifest.json` 的 `id: local-lyrics`），负责 LRC / SYLT / USLT 解析、歌词同步、滚动高亮、底栏歌词和桌面 Caption。
它通过公开 `player`、`lyrics`、`librarySource` 服务通信，并随播放器依赖一起加载与卸载；
本仓库不再包含任何歌词解析代码或歌词插件源码。构建、安装、来源优先级和边界见该仓库的
[`docs/local-lyrics.md`](https://github.com/kino14910/kem-local-player-lyrics/blob/main/docs/local-lyrics.md)。

## 音乐目录管理

导航页的「管理音乐目录」打开 Bits UI Dialog，集中查看、添加和移除音乐目录，并显示导入进度、空目录、读取失败与按文件名回退的告警。目录以所选文件夹的相对根名加内容指纹识别：重复选择同一目录不会重复导入，内容变化时原地刷新并保留未变文件的播放身份；移除只删除曲库中的曲目并释放 Blob URL，不读写或删除磁盘文件。

KEM 目前不向 Renderer 暴露绝对路径或目录选择桥接，所以目录身份是本会话内的相对路径，功能沿用 `<input type="file" webkitdirectory>` 目录选择。Host 重启或停用插件后目录与曲库一样清空，需要重新添加；持久化仍被 `docs/sqlite-migration-plan.md` 中记录的 Host-to-Renderer RPC 阻塞。

## 曲库表格与搜索

播放列表由 `PlaylistView.svelte` 承载，基于 `@humanspeak/svelte-headless-table` v7 的 Runes API：点击表头排序、拖动表头右缘调整列宽（双击按内容自适应）、拖动表头调整列顺序、右键表头勾选显示的列，多选模式使用 Bits UI `Toggle` 与 `Checkbox`（含全选与 indeterminate），虚拟滚动由表格自带的 `addVirtualScroll` 提供。列序号始终显示曲库中的原始位置，双击行按原始下标播放，因此筛选、排序和虚拟滚动都不会改变播放目标。

搜索框由 `PlaylistSearch.svelte` 提供，过滤逻辑在 `search-tracks.ts`：歌曲名、艺术家、专辑与文件名参与匹配，忽略大小写并做 NFKC 归一，多个空格分隔的词按「与」组合；空查询返回完整曲库。

## SQLite Host 后端

Host 插件会在用户数据目录下创建 `local-player/library.sqlite3`，默认从实验性的 `ctx.baseUrl` 推导目录，也支持可选的 `dataDir` Host 配置。数据库启用外键、WAL 和 `busy_timeout`，通过 `PRAGMA user_version` 管理 Schema，并拒绝打开更高版本。

Host 以 `localPlayerLibrary` 服务提供曲库读取、绝对路径目录导入、取消、进度和设置能力。Host 可信配置 `allowedRoots` 接受绝对目录数组。服务只扫描规范化后位于这些根目录内的路径，配置缺省时拒绝导入。扫描串行执行，同一根可重扫，父子曲库根重叠时返回错误。导入按批次事务写入，文件缺失只更新数据库状态。歌词解析与缓存已迁出播放器；旧 `lyrics_json` 列仅为兼容既有 SQLite Schema，新导入将其写为 `null`。停用插件时会取消并等待在途导入结束，再关闭数据库。

当前 KEM 尚没有通用 Host-to-Renderer RPC、返回绝对路径的目录选择器或本地媒体重开桥接，因此 Renderer 仍使用现有内存曲库，SQLite 服务尚未接入导航页与底栏。Host 运行时须提供 `node:sqlite`。详细边界和后续任务见 [`docs/sqlite-migration-plan.md`](./docs/sqlite-migration-plan.md)。

## 验收

```sh
pnpm run check   # TypeScript + Svelte
pnpm test        # 构建 + bundle、Host、SQLite、扫描与播放器回归测试
pnpm run build   # 只构建
```

`pnpm test` 会先构建播放器，再检查入口与分块的 ESM 导入图、相对路径和共享裸导入。测试使用 Node 的 `--conditions=browser` 选中真实 Svelte 客户端运行时，原生导入入口并验证 Cordis 默认导出、导航/底栏注册与桌面资源清理；同时验证 Host `bootId` 变化时旧曲目与 ObjectURL 会被回收。Host 测试使用真实临时目录和 SQLite，覆盖幂等导入、歌词不进入 Host 缓存、缺失文件、取消后重启恢复、Schema 完整性及音乐文件 SHA-256 不变性。歌词插件自身的 LRC / SYLT / USLT、时钟同步、快速切歌、设置、依赖缺失和 Provider 卸载测试在独立仓库中执行。

在 KEM 里的人工验收：

1. 启用 `local-player` 与 `local-lyrics`，打开导航「本地播放器」，点击「管理音乐目录」并添加包含 LRC、ID3 SYLT 或 USLT 歌词的音频文件夹。
2. 底栏出现控制条，导航页与底栏显示同一曲目，进度同步；歌词插件底栏与「歌词」导航页显示当前行。
3. 切到其他导航页再切回，底栏保持挂载、播放不中断。
4. 托盘菜单可播放/暂停、上一首、下一首；桌面 Caption 显示歌词插件提供的当前行。
5. 停用歌词插件，其导航项、底栏与 Caption 消失，播放不中断；停用播放器时歌词插件先卸载，随后播放器导航项、底栏和托盘菜单消失。重新启用播放器后曲库清空。
6. 在另一个窗口停用同一个插件，当前窗口无需操作即可释放底栏与播放；在「运行时」点击「重载 Host」后按新 bundle 重新激活。

## 创建和发布插件

1. 在 `package.json` 中设置 npm 包名、版本、作者和描述。将 `manifest.json` 的 `id` 换成自己的唯一标识，以小写字母开头，可含小写字母、数字和连字符，最长 64 个字符。更新 `manifest.json` 的 `title`、`description`、`client.label` 以及 `category` / `tags`（分类只能取 KEM 已定义的值）；设置项写入 `config.json`。
2. 运行 `pnpm pack` 或 `npm pack`。`prepack` 会重新构建；`.tgz` 包含整个 `dist/`（入口及分块）、独立的 `host.mjs`、整个 `host-dist/`（入口及分块）、`manifest.json`、`config.json`、`package.json` 和 README。不包含源码、测试或旧版播放器。可用 `tar -tf kem-local-player-<version>.tgz` 检查包内路径。
3. 准备发布时，移除 `private: true`，将包发布到目标 npm registry，再将对应包名和版本加入 KEM 市场索引。

`manifest.json` 的 `client.entry` 使用相对于 `client.root` 的 `./` 路径。KEM 从该客户端发布根目录加载 ESM 模块图，而不是读取单文件并求值。
