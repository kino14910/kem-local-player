# Audio Engine 实施计划

## 目标

将当前由 `PlayerFooter.svelte` 持有 `HTMLAudioElement` 的实现，迁移为插件 activation 独占的 Web Audio Engine。

首期采用：

```text
HTMLAudioElement
  -> MediaElementAudioSourceNode
  -> Track GainNode
  -> 10 段 Biquad EQ
  -> AnalyserNode
  -> Master GainNode
  -> AudioContext.destination
```

## 首期范围

- 单窗口、单 AudioEngine、单 HTMLAudioElement。
- 播放、暂停、停止、Seek、进度、播放结束状态。
- 基于 AudioParam 的淡入淡出，不再依赖 requestAnimationFrame。
- 用户音量、10 段均衡器、频谱分析节点。
- AudioContext 创建、恢复、关闭和节点清理。
- 快速切歌的命令代次与取消。
- 插件卸载和 Host bootId 变化时的完整释放。
- 保留现有文件夹选择、Blob URL、歌词和托盘控制。

## 非目标

- 不引入 FFmpeg、WebCodecs 或完整自定义解码器。
- 不实现 AudioWorklet 流式音源。
- 不实现双曲交叉播放或 gapless。
- 不改造 `legacy/window-player`。
- 不实现多窗口共享播放实例。
- 不增加自定义文件协议；继续使用现有 File/Blob URL。

## 阶段与依赖

### P0：环境基线

- [ ] 确认目标 KEM 的 Electron/Chromium 版本。
- [ ] 验证目标环境自动播放策略、后台节流和 Blob URL 播放。
- [ ] 建立 MP3、FLAC、Ogg、Opus、WAV、M4A/AAC、WebM 实测矩阵。

当前仓库未声明 Electron 版本，因此此项需要在真实 KEM 宿主中完成，不阻塞纯 Web Audio 核心实现。

### P1：Audio Engine 核心

- [x] 新增 `src/audio/types.ts`。
- [x] 新增 `src/audio/media-source.ts`。
- [x] 新增 `src/audio/engine.ts`。
- [x] 管理 AudioContext、媒体元素、MediaElementAudioSourceNode。
- [x] 管理 load/play/pause/stop/seek 命令代次。
- [x] 映射 loading、playing、paused、buffering、seeking、pausing、ended、error。
- [x] 处理自动播放拒绝和状态恢复。

### P2：处理图

- [x] 新增 `src/audio/processing-graph.ts`。
- [x] Track Gain 与 Master Gain 分离。
- [x] 创建 10 段 Biquad EQ。
- [x] 创建 AnalyserNode。
- [x] 使用 AudioContext.currentTime 调度淡入淡出。
- [x] 提供均衡器设置和节点清理。

### P3：播放器解耦

- [x] 由 `src/core/player-service.ts` 承担 Controller/状态桥，不额外引入 `player-controller.ts`。
- [x] 将 `src/player-store.ts` 收敛为曲库与 UI 状态门面。
- [x] 移除 `PlayerFooter.svelte` 中的 `<audio>` 和 `attachAudio`。
- [x] 在 `src/client.ts` 中通过 PlayerService 销毁 Engine。
- [x] 修复快速连续切歌、footer 生命周期和结束策略。
- [x] Host bootId 变化时取消导入和播放命令。

### P4：曲库资源治理

- [x] 导入任务增加 generation，过期结果会回滚已创建的 ObjectURL。
- [ ] 元数据解析改为有界并发。
- [ ] 导入失败时覆盖歌词读取等异常路径的资源回滚。
- [x] 曲库继续拥有音频与封面 URL，Engine 不负责 revoke。

### P5：测试与验收

- [x] 保留现有 bundle、曲库、专辑和歌词测试。
- [x] 将旧 HTMLAudioElement mock 测试迁移到 Engine/Controller fake。
- [x] 增加状态机、取消、Seek、淡入淡出和 dispose 单元测试。
- [x] 运行 `pnpm run check`、`pnpm run build` 和音频/播放器专项测试。
- [x] 运行完整 `pnpm test`（32 项通过）。
- [ ] 在真实 KEM 中执行播放、托盘、后台、Host reload 和格式矩阵验收。

## 关键设计约束

1. AudioEngine 属于插件 activation，不属于任何 Svelte 组件。
2. 每个音频元素只创建一个 MediaElementAudioSourceNode。
3. 曲目切换复用媒体元素和处理图，不重建节点。
4. HTMLAudioElement.volume 固定为 1，用户音量只经过 Master GainNode。
5. 所有异步命令必须检查 generation，过期结果不得写入状态。
6. `pause()` 保留媒体资源，`stop()` 释放当前 src，`dispose()` 关闭整个 Engine。
7. Engine 不 revoke 曲库 URL，避免切歌后曲目不可再次播放。
8. 淡入淡出的增益曲线由 AudioParam 执行；普通定时器只负责控制动作。
9. 无新运行时依赖，保持 KEM 原生 ESM 和 4 MiB 构建预算。

## 验收标准

- 现有用户操作保持可用，播放不再依赖 footer 挂载。
- 快速连续切歌最终曲目与累计意图一致。
- 500ms 淡入淡出由音频时钟驱动，不依赖 UI 帧。
- Seek 后进度主动更新，实际媒体时长优先。
- 自动播放拒绝、格式错误和加载错误均可见。
- 50 次切歌后节点、监听器和媒体加载数量保持稳定。
- dispose 后 AudioContext 关闭、媒体停止、节点断开、状态订阅取消。
- 插件卸载或 Host 重启后，旧导入任务不能重新写入曲库。
- 构建保持原生 ESM，无非预期的裸导入，客户端产物不超过 4 MiB。

## 当前执行顺序

1. P1 与 P2 先实现可独立测试的 Engine 和处理图。
2. P3 接入现有 UI，保持公开操作函数兼容。
3. P4 在处理链路稳定后治理导入竞态。
4. P5 补充自动化测试，最后执行真实宿主验收。
