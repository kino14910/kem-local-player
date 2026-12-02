# Local Player API（第一阶段）

`local-player` 在激活时把播放器能力注册为 Cordis 服务 `player`。其他客户端插件通过
`inject: ['player']` 取得类型安全的公开接口，不需要、也不允许导入 `src/client/core`、
`src/client/state/player-store.ts` 或 Svelte Store。

- 公共契约：`packages/plugin-api/src/player.ts`、`providers.ts`
- 运行时实现：`src/client/services/player-api.ts`（门面 + 注册）、`src/client/core/player-service.ts`（播放内核）
- 注册位置：`src/index.ts` 的 `apply(ctx)`
- 消费者示例：`examples/player-consumer/client.ts`

## 1. 注册与生命周期

```ts
// src/index.ts（节选）
const service = new PlayerService();
ctx.effect(() => () => service.dispose());
registerPlayerApi(ctx, createPlayerApi(service));
```

`registerPlayerApi(host, service)` 做两件事：

1. `host.provide('player', api)`：服务归属 `local-player` 的 Fiber，同一 scope 重复注册会抛错。
2. `host.effect(() => () => service.dispose())` 回收 API 实例。Cordis 在依赖方退出后回收提供方的服务与 effect。

生命周期保证：

| 事件 | 结果 |
| --- | --- |
| `local-player` 激活 | 注册 `player` 服务，`api.version === 1` |
| 消费者插件激活 | Cordis 解析 `inject: ['player']` 后才执行 `apply` |
| 消费者插件卸载 | 带 `scope` 的订阅随消费者 Fiber 释放；播放器不受影响 |
| `local-player` 卸载 | 消费者 Fiber 自动卸载，随后服务移除、API 失效（`PLUGIN_INACTIVE`）、播放资源释放 |
| 重新启用 | 创建新的 `PlayerService`、API 和底栏动作注册表 |

API 失效后所有读取/控制都 reject `PLUGIN_INACTIVE`，旧订阅不再收到事件。

## 2. 公开接口

```ts
interface PlayerApi {
  readonly version: 1;
  getCapabilities(): Promise<PlayerCapabilities>;
  getSnapshot(): Promise<PlayerSnapshot>;
  getCurrentTrack(): Promise<PlayerTrack | null>;
  getTrack(input: { trackId: string }): Promise<PlayerTrack | null>;
  getTrackSources(input: { trackId: string }): Promise<PlayerTrackSources>;
  getPlaybackState(): Promise<PlaybackState>;
  getProgress(): Promise<PlaybackProgress>;
  getClock(): Promise<PlaybackClock>;
  getVolume(): Promise<VolumeState>;

  play(input?: { trackId?: string }): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  seek(input: { seconds: number }): Promise<PlaybackProgress>;
  setVolume(input: VolumeCommand): Promise<void>;

  subscribe(input: {
    events?: readonly PlayerEventType[];
    listener: (event: PlayerEvent) => void;
    scope?: PlayerEffectScope;
  }): Subscription<PlayerEvent>;

  readonly queue: PlayerQueueApi;
}
```

返回值为冻结的纯数据快照：不含内部 `PlayerState`、`Track`、歌词数组、`File`、
`blob:` URL、相对路径或绝对路径。`queue.get()` 的分页、`items` 与每个条目同样冻结。

### 边界与校验

| 输入 | 行为 |
| --- | --- |
| `play({ trackId })` / `queue.play` / `queue.add` / `queue.move` 的未知 id | reject `NOT_FOUND`，队列不变 |
| `queue.remove` 的未知 id | 忽略（幂等删除） |
| `queue.get` 的负数/非有限 `offset`、`limit` | reject `INVALID_ARGUMENT`；`limit` 超过队列时截断 |
| `queue.add` 的 `position.index` | 负数 reject，越界由队列截断 |
| `seek` 负数或非有限值 | reject `INVALID_ARGUMENT`；超过时长截断到 `duration` |
| `setVolume` 超出 `[0, 1]`、同时给 `volume` 与 `muted`、类型不符 | reject `INVALID_ARGUMENT`，播放器状态不变 |
| 未知事件类型 | `subscribe` 同步抛 `INVALID_ARGUMENT` |
| API 已卸载 | reject `PLUGIN_INACTIVE` |

错误统一为 `PlayerApiError`（`src/client/services/player-api.ts`），`code` 取自 `PluginApiError['code']`。
消费者不需要（也不能）导入这个类：按 `error.code` 分支即可。

### 队列语义

- `revision` 只随成功的队列变更递增，并由 `queue.changed` 携带。
- `add` 复制队列中已有条目（同一曲目可重复出现），默认追加到末尾，`next` 插到当前曲目之后。
- `move` 只改顺序：当前曲目按 id 重新定位，播放不中断。
- `remove`/`clear` 移除当前曲目时才停止播放；`clear({ keepCurrent: true })` 只保留当前条目且不打断播放。
- 被移除曲目的 `blob:` URL 由内核回收，公开侧不再持有。

## 3. PlaybackClock

```ts
position = clock.positionSeconds
         + (monotonicNow() - clock.anchorMonotonicMs) / 1000 * clock.rate
```

- `positionSeconds` 是 **`anchorMonotonicMs` 时刻**的位置；`anchorMonotonicMs` 来自单调时钟
  （渲染进程 `performance.now()`），不受系统时间调整影响。
- `rate`：播放中为 `1`，其余状态（`idle`/`loading`/`paused`/`buffering`/`stopped`/`error`）为 `0`，
  因此暂停后无论隔多久推算都不会继续累加。
- 锚点在 play / pause / stop / seek / 切歌 / 引擎权威位置更新时重置；`getClock()` 与
  `getProgress()` 在同一次快照内一致。
- `pause()` 会用推算位置冻结 `position`，避免时钟回跳最多一个 `timeupdate` 周期。
- `sessionId` 标识播放器会话：`dispose()`、Host 重启后变化；**切歌不变**。
- `trackId` 标识位置所属曲目。缓存时钟的消费者必须同时比较 `sessionId` 与 `trackId`，
  不一致就丢弃并重新 `getClock()`。

歌词类消费者只需低频读取 `getClock()`（例如每 250–1000ms），在自己的 UI 循环里用上式推算，
不必订阅 `progress` 事件。

## 4. 事件

| 类型 | 负载 |
| --- | --- |
| `state.changed` | `state` |
| `track.changed` | `track`、`queueRevision` |
| `progress` | `progress`、`clock` |
| `volume.changed` | `volume` |
| `queue.changed` | `revision` |
| `ended` | 结束的 `track` |
| `error` | `error` |

- 不传 `events` 订阅全部；传数组只接收列出的类型；传空数组不接收任何事件。
- `sequence` 在同一个 `sessionId` 内严格递增，会话切换后从 1 重新开始；
  `emittedAt` 是墙上时间，仅用于日志。
- 事件在播放器状态更新之后发出，顺序与状态变化一致；监听器抛错只影响自身，不影响其他订阅者。
- `progress` 由引擎 `timeupdate`（约 4Hz）驱动，不做额外轮询；不需要高精度时优先用 `getClock()`。
- `unsubscribe()` 幂等且立即生效；`closed` 反映状态。
- `scope` 传入消费者自己的 `ctx` 时，订阅随该 Fiber 卸载释放；不传则由消费者自行 `unsubscribe`，
  播放器卸载时仍会统一回收。
- 事件对象与负载同样冻结。

## 5. 能力模型

```ts
interface PlayerCapabilities {
  readonly read: boolean;      // 读取状态、曲目、进度、音量、队列读取与事件订阅
  readonly control: boolean;   // play/pause/stop/next/previous/seek/setVolume
  readonly queueWrite: boolean;// queue.play/add/remove/move/clear
  readonly clock: boolean;     // getClock
}
```

未授予的区域直接 reject `PERMISSION_DENIED`，不会静默返回空数据；`getCapabilities()`
始终可读，便于消费者先探测。当前 `local-player` 以全量能力注册，因为 KEM 客户端插件是
受信任代码：这套标记是**契约与一致性机制，不是安全沙箱**，与 Cordis `inject` 一样不提供隔离。
将来若要收窄（例如只读播放器视图），在 `createPlayerApi(service, { capabilities })` 传入即可，
公开类型不变。

## 6. 曲目来源（第二阶段已实现）

- `PlayerTrack` 只暴露展示字段与两个稳定引用：
  - `artwork: { id, mimeType }`：会话内稳定，`id` 等于曲目 id，不是 URL；
  - `source: { id: 'audio:<trackId>', kind: 'audio' }`：音频来源句柄。仅当曲目确实有可读字节时存在，
    可直接交给 `librarySource.open()`。
- `player.getTrackSources({ trackId })` 返回 `{ audio, lyricsSidecar }`，是获取同目录 LRC 句柄的
  唯一方式；句柄 id 由播放器签发，插件无法凭路径构造。
- 句柄生命周期与队列一致：曲目在队列中时有效；被移除、重新导入或播放器卸载后新 open 会
  reject `NOT_FOUND`。已经打开的 Reader 持有自己的快照，不受后续移除影响。
- 播放器不解析或缓存歌词，内部也没有 `Track.lyrics`；`local-lyrics`（独立仓库
  [kem-local-player-lyrics](https://github.com/kino14910/kem-local-player-lyrics)）通过上述公开服务提供
  LRC / SYLT / USLT 文档，见 [`lyrics-api.md`](./lyrics-api.md)。

## 7. 消费者插件示例

完整可运行代码见 `examples/player-consumer/client.ts`。它只导入类型文件本身，不导入
`src/client/core` 或 `src/client/state/player-store.ts`：

```ts
import type {
  PlayerApi,
  PlayerEvent,
  PlaybackClock,
} from '../../packages/plugin-api/src/index.ts';

interface Context {
  readonly player: PlayerApi;       // inject: ['player']
  effect(setup: () => unknown): unknown;
}

export default {
  inject: ['player'],
  apply(ctx: Context) {
    const subscription = ctx.player.subscribe({
      events: ['track.changed', 'state.changed'],
      listener: (event: PlayerEvent) => console.info(event.type, event.sequence),
      scope: ctx,                              // 随本插件 Fiber 释放
    });

    const timer = setInterval(async () => {
      const clock: PlaybackClock = await ctx.player.getClock();
      if (!clock.trackId) return;
      const position =
        clock.positionSeconds +
        ((performance.now() - clock.anchorMonotonicMs) / 1000) * clock.rate;
      console.info(clock.trackId, position);
    }, 500);

    ctx.effect(() => () => {
      clearInterval(timer);
      subscription.unsubscribe();
    });

    void ctx.player.getSnapshot().then((snapshot) => console.info(snapshot.state));
    void ctx.player.play();                    // 或 pause()
  },
};
```

如果希望 `ctx.player` 直接获得类型，而不是像示例那样声明局部 `Context`，可在自己的插件里做
模块增强（纯类型，不产生运行时导入）。`packages/plugin-api` 目前是 `private` 的本地类型包，
独立仓库的插件需要先把它复制或发布成可安装的包，再改下面对应的模块名：

```ts
import type { PlayerApi } from '../../packages/plugin-api/src/index.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    player: PlayerApi;
  }
}
```

`src/index.ts` 不这么做，是为了让插件 bundle 不依赖 `@deepseek-ai/cordis` 的类型路径；
`@deepseek-ai/cordis` 只是本仓库的 devDependency，用于集成测试，不进入 `dist/`。

## 8. 测试

```sh
node --conditions=browser --test tests/player-api.test.mjs        # 门面契约
node --conditions=browser --test tests/player-api-cordis.test.mjs # 真实 Cordis 注入与卸载
node --conditions=browser --test tests/*.test.mjs                 # 全量回归
```

- `tests/player-api.test.mjs`：快照隔离与冻结、分页边界、队列语义、传输控制、参数校验、
  事件过滤/顺序/幂等退订、时钟推算与锚点、能力门控、dispose 失效、重复注册、消费者 scope、
  重新激活后的独立实例。
- `tests/player-api-cordis.test.mjs`：用真实 `@deepseek-ai/cordis` 验证 `inject` 解析、
  消费者卸载释放订阅、依赖服务消失时消费者 Fiber 自动卸载、旧实例 reject `PLUGIN_INACTIVE`、
  同 scope 重复注册被拒绝，并原样加载 `examples/player-consumer`。
- `tests/player-service.test.mjs`、`tests/player-store.test.mjs` 继续覆盖播放内核、淡入淡出、
  导入、Host 重启与 UI store，API 变更未改变其行为。

## 9. 已知限制

- 视图型数据仍有限：`PlayerTrack` 不含 `trackNumber`/`discNumber`/`year`，因为内部 `Track`
  尚未提供；补齐需要扩展导入元数据，放在后续阶段。
- `artwork.id` 目前无法解析为像素，宿主尚未提供封面读取接口；公开侧只保证引用稳定。
- 队列 `add` 只能复制队列中已有条目，不能添加外部曲目；真正的导入仍走 UI/未来的库服务。
- 能力标记只是声明式约束，不构成安全边界；同一个 Cordis 服务作用域内的消费者共享该次播放器激活的实例。
- 播放速率固定为 1，`rate` 只有 0/1 两种取值；变速播放需要扩展引擎。
- 无持久化：曲库、队列、会话都在内存中，Host 重启后清空（与 `docs/sqlite-migration-plan.md` 一致）。

## 10. 第二阶段（Lyrics API）状态

第二阶段已交付 `lyrics` 与 `librarySource` 两个服务，接口、校验、缓存与生命周期见
[`lyrics-api.md`](./lyrics-api.md)。歌词插件仍需要的接口都已具备：

1. `player.getClock()` + `player.subscribe({ events: ['track.changed', 'state.changed', 'ended'] })`
   —— 歌词时间轴与换歌信号。
2. `player.getTrackSources()` / `PlayerTrack.source` + `librarySource.open()`
   —— 读取音频与同目录 LRC，不暴露路径。
3. `lyrics.register(provider, { scope })` / `lyrics.getForTrack({ trackId })`
   —— 注册 LRC/USLT 解析结果并统一取用；SYLT 同样由独立仓库的 `local-lyrics` 插件解析。
4. `PlayerCapabilities.read` + `clock` —— 声明歌词插件所需的最小读取能力。
5. `PlayerEffectScope` —— 订阅、Provider 与 Reader 绑定到插件 Fiber。
