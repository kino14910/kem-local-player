# Lyrics API 与歌词服务基础设施（第二阶段）

`local-player` 在激活时注册三个 Cordis 服务。歌词插件只依赖公开类型，不导入
`src/client/core`、`src/client/state/player-store.ts` 或 Svelte Store：

| 服务 | 类型 | 实现 |
| --- | --- | --- |
| `player` | `PlayerApi` | `src/client/services/player-api.ts` |
| `lyrics` | `LyricsService` | `src/client/services/lyrics-service.ts` |
| `librarySource` | `LibrarySourceApi` | `src/client/services/library-source-api.ts` |

公共契约：`packages/plugin-api/src/providers.ts`、`player.ts`、`common.ts`。
消费者示例：`examples/lyrics-consumer/client.ts`。

## 1. 注册与生命周期

```ts
// src/index.ts（节选）
const service = new PlayerService();
ctx.effect(() => () => service.dispose());
const playerApi = createPlayerApi(service);
registerPlayerApi(ctx, playerApi);
registerLyricsService(ctx, lyrics);
registerLibrarySourceService(ctx, createLibrarySourceApi({ resolve }));
```

- 每次 `apply` 发布新的服务实例，分别通过 `ctx.provide(name, api)` 和 `ctx.effect(() => () => dispose())` 绑定到当前 Fiber。
- Cordis 等待依赖方卸载后，回收提供方服务、API 和播放资源。
- 任一服务卸载后，旧引用调用都会 reject `PLUGIN_INACTIVE`；`lyrics.register` 同样失效。
- 消费者插件通过 `inject` 声明依赖；`local-player` 卸载时 Cordis 会自动卸载依赖它的插件
  （`tests/lyrics-cordis.test.mjs` 有断言）。
- 服务名是 `player`、`lyrics`、`librarySource`，与项目既有的 camelCase 服务命名一致。

## 2. LyricsService

```ts
interface LyricsService {
  register(
    provider: LyricsProvider,
    options?: { readonly scope?: PlayerEffectScope },
  ): () => void;

  getForTrack(input: { readonly trackId: string }): Promise<LyricsDocument | null>;
}
```

`register`：

- `id` 必填、1–128 字符、`[A-Za-z0-9._:-]`、首字符字母或数字；重复 id 抛 `INVALID_ARGUMENT`。
- `priority` 必须是有限数字；`timeoutMs` 可选、非负。
- 返回的注销函数幂等；注销后该 Provider 不再参与查询，缓存立即失效。
- 传 `scope: ctx` 时，Provider 随该插件 Fiber 卸载自动注销；`scope.effect` 注册失败会回滚，
  不会留下没有归属的 Provider。

`getForTrack`：

1. 通过 `player.getTrack({ trackId })` 解析曲目；不存在时 reject `NOT_FOUND`。
2. 通过 `player.getTrackSources({ trackId })` 取授权句柄（音频与同目录 LRC）。
3. 按优先级顺序询问 Provider，返回第一个合法文档；全部没有结果返回 `null`。

### 查询顺序

- `priority` **数值越大越优先**。
- 相同 `priority` 按注册顺序（先注册先问）。
- 返回 `null` → 继续下一个。
- 抛错、返回非法文档、超时 → 记录错误后继续下一个（默认 `console.warn`，可用
  `createLyricsService({ onProviderError })` 接管）。
- 全部无结果 → 返回 `null`，不视为错误。

采用**顺序查询**而不是并发：结果由优先级唯一决定，不需要仲裁；本地 Provider 的读取是毫秒级，
并发只会放大文件读取和超时竞争。将来若要并发，需要额外的“优先级胜出/取消”协议，本阶段不做。

### 超时

- 默认 3000ms，可用 `createLyricsService({ timeoutMs })` 改，或 Provider 自带 `timeoutMs`。
- 超时视为失败（`DEPENDENCY_UNAVAILABLE`，`retryable: true`），继续下一个 Provider。
- 定时器在 Provider 结算时清除；不会累积。

### 缓存与并发

- 内存缓存，默认 32 条（`cacheSize: 0` 关闭），LRU 淘汰；不引入数据库或分布式缓存。
- 条目同时记录 Provider 修订号与 `PlayerSnapshot.queueRevision`：
  - **任何 Provider 注册或注销都会提升修订号并清空缓存**，不会返回旧 Provider 的结果；
  - 导入、刷新、增删队列会改变 `queueRevision`，因此 sidecar 变化后不会继续返回旧文档。
- `null` 结果不缓存，失败的 Provider 不会被“永久记住”。
- 同一 `(修订号, queueRevision, trackId)` 的并发请求共享一个进行中的查询（request dedupe）。
- 查询按 `trackId` 独立，没有“当前歌曲”共享状态，切歌不会用旧结果覆盖新歌曲。

## 3. LyricsDocument

```ts
interface LyricsDocument {
  readonly version: 1;
  readonly timed: boolean;
  readonly lines: readonly LyricLine[];
  readonly offsetSeconds: number;
  readonly language?: string;
  readonly sourceId?: string;
}

interface LyricLine {
  readonly at: number;        // 行开始，秒
  readonly end?: number;      // 行结束，秒，不得越过下一行
  readonly text: string;
  readonly words?: readonly LyricWord[];
}

interface LyricWord {
  readonly at: number;        // 词开始，秒
  readonly end: number;       // 词结束，秒
  readonly text: string;
}
```

- **所有时间单位是秒**，不混用毫秒；`offsetSeconds` 是整份歌词的全局偏移，
  显示时间 = `line.at + offsetSeconds`。
- `timed` 必须显式给出：
  - `true`：同步歌词（LRC / SYLT / 逐字），`at` 单调不减，可带 `end` 与 `words`；
  - `false`：纯文本（USLT 等），每行 `at === 0`，禁止 `end` 与 `words`。
  不允许用 `lines[0].at === 0` 推断是否同步。
- 空 `text` 允许（间奏占位）；文本原样保留，不去空格、不合并。
- `sourceId` 缺省时由服务填入产生它的 Provider id。

### 校验

`normalizeLyricsDocument()` 是唯一入口，Provider 的返回值一律经过它：

| 规则 | 失败码 |
| --- | --- |
| `version` 必须为 `1` | `VERSION_MISMATCH` |
| `timed` 必须是 boolean、`lines` 必须是数组、`offsetSeconds` 必须有限 | `INVALID_ARGUMENT` |
| `at`/`end`/词时间必须有限，禁止 NaN/Infinity | `INVALID_ARGUMENT` |
| `timed` 时 `at` 单调不减；`end >= at` 且不越过下一行 | `INVALID_ARGUMENT` |
| `words` 有序、在行区间内、`end >= at` | `INVALID_ARGUMENT` |
| 非同步歌词带 `at != 0`、`end` 或 `words` | `INVALID_ARGUMENT` |
| 行数 > 20000 或单行词数 > 2000 | `RESOURCE_EXHAUSTED` |

非法文档不会进入缓存，也不会让播放器崩溃：服务按“该 Provider 失败”处理并继续。
校验通过后整份文档被深度冻结，消费者无法修改共享数据。

## 4. LibrarySourceApi

```ts
interface LibrarySourceApi {
  open(
    handle: TrackSourceHandle,
    options?: { readonly scope?: PlayerEffectScope },
  ): Promise<TrackSourceReader>;
}

interface TrackSourceReader {
  size(): Promise<number>;
  read(offset: number, length: number): Promise<Uint8Array>;
  close(): void;
}
```

### 句柄

- 由播放器签发，只有两种：`audio:<trackId>` 与 `lyrics-sidecar:<trackId>`。
- 解析规则 `^(audio|lyrics-sidecar):([A-Za-z0-9_-]{1,128})$`，`kind` 必须与 id 前缀一致。
- 不含文件名、相对路径、URL，所以 `../`、绝对路径、路径分隔符无法表达，会在任何查找之前
  reject `INVALID_ARGUMENT`；不存在或已移除的曲目 reject `NOT_FOUND`。
- 伪造 id 最多指向“用户已经导入的另一首曲目”，无法越出用户授权的曲库。
- 稳定期：曲目未变时 id 稳定（同一文件在目录刷新时被复用，id 不变）；
  文件内容变化会生成新曲目与新 id；目录移除、播放器卸载后旧 id 失效。

### 读取

- Reader 直接读取内存中的 `File`/`Blob`，不重新引入文件系统访问、不复制整份文件。
- `read` 会校验 `offset`/`length` 为非负有限数，越界自动截断到文件末尾，`offset >= size` 返回空数组。
- 单次 `read` 上限 8 MiB（`MAX_READ_BYTES`），超过 reject `RESOURCE_EXHAUSTED`；
  大文件请分块读取。
- 读取异常统一包装为 `INTERNAL_ERROR`（`retryable: true`）。
- `close()` 幂等；关闭后 `size`/`read` reject `PLUGIN_INACTIVE`。
- 多个 Reader 相互独立，可以并发交错读取。
- `open(handle, { scope: ctx })` 让 Reader 随插件 Fiber 关闭；不传 scope 时由调用方负责关闭，
  播放器卸载时仍会关闭所有未关闭的 Reader。
- 目录被移除时：新 `open` 失败；**已打开的 Reader 保留自己的快照**，不会读到半截或抛错。

## 5. Sidecar 发现规则

导入目录时，`local-player` 只在**同一目录**内按**同名 basename** 配对 `.lrc`：

- `song.flac` / `song.mp3` → `song.lrc`；
- 扩展名大小写不敏感（`.lrc` / `.LRC` / `.Lrc`）；
- 多个候选时优先**大小写完全一致**的 `<base>.lrc`，否则按文件名字典序取第一个（稳定可复现）；
- 不做前缀或模糊匹配：`song-remix.mp3` 不会匹配 `song.lrc`；
- 不同目录的同名文件互不干扰（先按目录分组再按 basename 匹配）；
- 同一首歌的多种编码（`song.flac` 与 `song.mp3`）会共享同一个 `song.lrc`，这是唯一允许的复用；
- 匹配结果保存在内部 `Track.sidecar`，公开侧只暴露 `lyrics-sidecar:<trackId>` 句柄。

LRC 只在消费者侧解析：`local-player` 不读取、不解析 sidecar 内容。

## 6. 当前歌词职责划分

第三阶段已由独立 `local-lyrics` 接管歌词解析、同步和 UI：

- 播放器不再包含 `Track.lyrics`、`parseSyltLyrics()`、`currentLyric()` 或内置歌词 Provider。
- 播放器只提供 `player` / `lyrics` / `librarySource` 与 sidecar 发现，不解析歌词格式。
- 独立插件注册 LRC（30）、SYLT（20）、USLT（10）三个 Provider，按优先级返回首个有效文档。
- 旧 SQLite `lyrics_json` 列仅用于兼容既有数据库迁移，新导入写入 `null`，不再读取或解析。
- 详细实现和安装方式见独立仓库 [kem-local-player-lyrics](https://github.com/kino14910/kem-local-player-lyrics) 的 [`docs/local-lyrics.md`](https://github.com/kino14910/kem-local-player-lyrics/blob/main/docs/local-lyrics.md)。

## 7. 消费者插件

真实 KEM 插件把依赖写在 `manifest.json` 的 `client.requires`（字符串 id 数组），
`package.json` 只保留 npm 字段并用 `kem` 指向静态文档：

```json
{
  "kem": {
    "manifest": "./manifest.json",
    "configuration": "./config.json"
  }
}
```

```json
{
  "id": "local-lyrics",
  "apiVersion": 1,
  "host": "./host.mjs",
  "category": "media",
  "client": {
    "root": "./dist",
    "entry": "./client.js",
    "label": "桌面歌词",
    "requires": ["local-player"]
  }
}
```

Host 会按依赖排序；`local-player` 缺失时该插件被标记为
`Client prerequisite unavailable: local-player`，不会加载。

插件代码（完整版见 `examples/lyrics-consumer/client.ts`）：

```ts
import type {
  LibrarySourceApi,
  LyricsDocument,
  LyricsProvider,
  LyricsService,
  PlayerApi,
} from '../../packages/plugin-api/src/index.ts';

interface Context {
  readonly player: PlayerApi;
  readonly lyrics: LyricsService;
  readonly librarySource: LibrarySourceApi;
  effect(setup: () => unknown): unknown;
}

export default {
  inject: ['player', 'lyrics', 'librarySource'],
  apply(ctx: Context) {
    const provider: LyricsProvider = {
      id: 'local-lyrics.lrc-sidecar',
      priority: 10,
      timeoutMs: 2_000,
      async get({ lyricsSource }) {
        if (!lyricsSource) return null;               // 交给下一个 Provider
        const reader = await ctx.librarySource.open(lyricsSource);
        try {
          const size = await reader.size();
          const bytes = await reader.read(0, size);   // 小文件一次读完；大文件分块
          return parseLrc(new TextDecoder().decode(bytes));
        } finally {
          reader.close();
        }
      },
    };

    ctx.lyrics.register(provider, { scope: ctx });

    ctx.player.subscribe({
      events: ['track.changed'],
      scope: ctx,
      listener: (event) => {
        if (event.type !== 'track.changed' || !event.track) return;
        void ctx.lyrics.getForTrack({ trackId: event.track.id }).then((document) => {
          // document.timed / document.lines / document.offsetSeconds
        });
      },
    });
  },
};
```

## 8. 测试

```sh
node --conditions=browser --test tests/lyrics-document.test.mjs     # 文档校验
node --conditions=browser --test tests/lyrics-service.test.mjs      # 注册/优先级/失败/缓存/并发
node --conditions=browser --test tests/library-source.test.mjs      # 句柄/读取/越权/关闭
node --conditions=browser --test tests/sidecar.test.mjs             # sidecar 匹配规则
node --conditions=browser --test tests/lyrics-cordis.test.mjs       # 真实 Cordis 注入与卸载
node --conditions=browser --test tests/*.test.mjs                   # 全量回归
```

## 9. 已知限制

- 标准 LRC、SYLT、USLT 已由独立插件实现；增强型 LRC 的逐字时间尚未拆成 `words`，当前按时间标签生成逐行文本。
- SYLT 本身提供逐行时间；当前把每行文本同时保留为一个 `word`，不会虚构真实逐字时间。
- Provider 不能被强制取消：超时只让服务继续下一个，底层 Promise 仍可能继续执行。
- 缓存以 `trackId` 为键；同文件重新导入得到新 id 时会重新查询，旧 id 缓存随修订号/队列变化失效。
- `artwork.id` 仍无法解析为像素。
- Reader 的快照策略意味着目录移除后不会打断已打开的读取，但也不释放其内存引用，直到关闭。
- 无持久化：曲库与 sidecar 索引随 Host 重启清空。

## 10. 后续可选增强

1. 增强型 LRC 的逐字 `words` 解析。
2. 歌词来源选择 UI（内嵌 / 同目录 / 手动指定），以及多份 sidecar 的冲突处理。
3. 桌面歌词窗口样式与逐行高亮配置；当前使用 KEM 已有 Caption bridge，不修改 KEM 内核。
4. 更多歌词格式与编码；当前 LRC 按 UTF-8 读取，SYLT/USLT 编码由 `music-metadata` 处理。
