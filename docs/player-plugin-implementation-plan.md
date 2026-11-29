# 音乐播放器插件化实施计划

## 1. 目标与约束

目标是在现有 KEM API v1 客户端插件和 Cordis `apply/ctx.effect` 生命周期上，逐步建立可复用的 Player Plugin API、Audio Plugin API 和子插件生态。

约束：

- 不替换现有 KEM 插件入口，不另建与 `kemDesktop` 无关的通信系统。
- 当前仓库不包含 KEM Host、Electron IPC 或通用 Typed RPC 源码；Host 侧能力需与宿主仓库协同实现。
- AudioContext、AudioNode、AudioWorkletNode 不进入 Electron IPC。
- 插件只依赖公共契约和宿主服务，不导入 Core 或其他插件的内部实现。
- 不为简单功能创建空插件壳。
- 保持现有播放、导入、歌词、托盘和底栏功能可用。

## 2. 里程碑

### M1：公共契约与 Core 播放服务

状态：已完成。

范围：

- 新增类型-only 公共 API 契约。
- Core 独占 `AudioEngine` / `WebAudioEngine` 与媒体元素生命周期，底栏不再持有音频生命周期。
- 引入稳定曲目 ID、明确播放状态、停止语义、事件和播放时钟。
- 保留现有 store 作为 UI 适配层，避免一次性重写全部界面。
- 更新单元测试、类型检查和构建契约。

验证结果：

- `pnpm run check`：通过，Svelte/TypeScript 0 错误、0 警告。
- `pnpm test`：通过，25/25 测试。
- 已覆盖 Engine 单例、稳定时钟、事件顺序、订阅清理、停止语义、队列变更、专辑顺序、Host 重启资源失效、淡入淡出与公共门面隔离。
- KEM Host 手工验收：已验证插件启用、本地播放器页面往返切换、底栏单实例，以及禁用/重新启用后导航与底栏的清理和恢复；当前音乐库为空，实际音频播放与歌词联动仍待有曲目时验收。

完成标准：

- 卸载或重新挂载底栏不会创建第二个媒体元素，也不会改变播放生命周期。
- 播放、暂停、停止、切歌、Seek、音量、静音和歌词显示行为不回归。
- 曲目使用稳定 ID，数组索引只作为 Core 内部实现。
- 公共 API 不依赖 Svelte、Electron 或浏览器音频对象。
- `pnpm run check`、`pnpm test`、`pnpm run build` 通过。

### M2：Audio Engine 与受控效果图

范围：

- Core 创建 AudioContext、MediaElementSource、Master Gain 和安全 Limiter。
- 实现固定 stage：`tone/dynamics/space/protection`。
- 实现效果私有 bus、参数校验、不透明句柄、bypass、交叉淡化和清理。
- 实现 Renderer 本地分析帧订阅。
- 明确 Context interrupted/closed 后的恢复策略。

完成标准：

- 插件无法获取 AudioContext 或任意连线能力。
- 效果注册、卸载和重排不会破坏 Core 安全输出链。
- 快速启停无可感知爆音，无持续节点、监听器或定时器增长。
- 分析数据不经过高频 Electron IPC。

### M3：Host 服务门面与设置

范围：

- 在 KEM Host 中接入统一 Typed RPC 适配层。
- 实现 capability 裁剪、设置 schema、持久化和自动设置界面。
- 为 Player/Audio 服务增加按 activation 隔离的门面。
- 增加依赖解析、版本协商和统一错误映射。

完成标准：

- 无权限插件不能调用控制、音频或窗口能力。
- 禁用后所有句柄、订阅和异步任务失效。
- 设置按插件隔离并支持版本迁移。

### M4：本地 Provider 与音频子插件

可并行实施：

- `metadata-provider-local`
- `lyrics-provider-local`
- `audio-equalizer`
- `audio-dynamics`
- `audio-reverb`
- `audio-visualizer`

完成标准：

- 每个子插件可独立启用、禁用和卸载。
- 插件之间只通过公共服务交互。
- Provider 失败可回退，不阻塞 Core 导入和播放。

### M5：桌面歌词

范围：

- 通用桌面窗口能力。
- 歌词窗口、同步、样式、交互和点击跳转。
- LRC 多时间戳、offset、USLT/SYLT 的统一时间轴。
- 与 Player 时钟和 Lyrics Service 同步。

完成标准：

- 桌面歌词不依赖播放器内部 store。
- 暂停、切歌、无歌词和 Host 重启状态正确。
- 窗口和订阅随插件生命周期完全回收。

### M6：后续可选插件

- `player-scrobbler`
- `player-sleep-timer`
- 在线 Lyrics Provider
- 在线 Metadata Provider
- 持久化曲库

这些功能在对应 Host 网络、存储和认证能力成熟后实施。

## 3. 依赖与并行关系

```text
M1 公共契约
  ├── M2 Audio Engine
  ├── M3 Host 服务门面与设置
  └── M4 本地 Provider

M2 + M3 + M4
        │
        ▼
M5 Desktop Lyrics
        │
        ▼
M6 可选插件
```

M3 的 Host 适配可与 M2 并行，但必须以 M1 冻结的契约为准。

## 4. 建议目录

```text
packages/plugin-api/src/
  common.ts
  player.ts
  audio.ts
  settings.ts
  providers.ts
  index.ts

src/core/
  player-service.ts
  media-element.ts
  audio-engine.ts
  audio-graph.ts
  audio-analysis.ts
  library-service.ts
  lyrics-registry.ts
  metadata-registry.ts

src/services/
  player-facade.ts
  audio-facade.ts
  settings-client.ts

plugins/
  metadata-provider-local/
  lyrics-provider-local/
  audio-equalizer/
  audio-dynamics/
  audio-reverb/
  audio-visualizer/
  desktop-lyrics/
```

宿主仓库需同步提供：

```text
plugin-host/
typed-rpc/
capabilities/
settings/
player-services/
desktop-windows/
audio-policy/
```

## 5. 风险与控制

| 风险 | 控制措施 |
| --- | --- |
| 当前工作区已有未提交改动 | 在任何重构前记录状态，不覆盖、不清理用户改动 |
| 一次性重写播放器导致回归 | 先保留 store 作为 UI 适配层，逐项迁移内部实现 |
| AudioContext 重建后旧句柄失效 | 句柄绑定 activation 和 graph generation |
| 效果卸载爆音 | bypass/交叉淡化，Context 时间不前进时原子回退 |
| AudioWorklet 无法真正注销模块 | 逻辑注销实例，processor 名称带插件 ID 和版本 |
| native ESM 插件共享 document | capability 仅防误用；不可信代码必须进程或 Worker 隔离 |
| 高频分析数据压垮 IPC | Renderer 本地订阅、帧复制、背压和丢帧 |
| Provider 直接依赖其他插件 | 统一 Registry 契约，按优先级和稳定 ID 解析 |

## 6. 每阶段交付物

- 公共 TypeScript 契约和类型测试。
- Core 服务实现及单元测试。
- Svelte UI 适配改动。
- 构建和包契约测试。
- 子插件 Manifest、入口和独立测试。
- 更新本计划中的里程碑状态。

## 7. 当前首批任务

1. 新增 `packages/plugin-api` 类型契约。
2. 新增 Core `PlayerService`，保留 `player-store.ts` 作为兼容适配层。
3. 将 `<audio>` 元素的所有权移到底栏之外。
4. 增加稳定曲目 ID、`stop()`、状态机和事件测试。
5. 运行类型检查、构建和完整测试。
6. 根据验证结果确定 M2 的 Audio Engine 接口落地顺序。
