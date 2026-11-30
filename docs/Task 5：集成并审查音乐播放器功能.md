# Task 5：集成并审查音乐播放器功能

前面四项任务已经由独立 Agent 并行完成：

1. PlaylistView 重构与 Svelte Headless Table。
2. 音乐目录管理 Dialog。
3. 自动播放设置。
4. 搜索功能。

现在请负责集成，不要重新实现已经完成的功能。

## 1. 审查所有实现

逐一检查四项任务的修改：

- 是否符合项目现有架构。
- 是否正确使用 Svelte 5 Runes。
- 是否存在重复状态、重复逻辑或不必要的依赖。
- 是否存在 API 使用错误或类型问题。
- 是否有破坏现有播放功能的改动。

尤其检查 `@humanspeak/svelte-headless-table` v7 的 API 使用，不要接受旧版 Store API 混入。

## 2. 完成组件集成

在 `PlayerMain.svelte` 中完成：

- 使用新的 PlaylistView 替代原 Playlist。
- 将音乐目录管理入口改为「管理音乐目录」。
- 接入 MusicDirectoryDialog。
- 接入 PlaylistSearch。
- 将搜索查询传入 PlaylistView。
- 确认自动播放设置正确影响目录导入后的播放行为。

避免把已经提取的组件逻辑重新放回 PlayerMain。

## 3. 重点检查交互

### Playlist

- 排序。
- 列宽调整。
- 列顺序调整。
- 右键菜单控制列可见性。
- 多选模式 Toggle。
- 全选和 indeterminate 状态。
- 虚拟滚动。

### Search

- 搜索歌曲名称、艺术家、专辑和文件名。
- 搜索与排序、Selection、Virtualization 协同工作。
- 搜索清空后恢复完整数据。

### Music Directory

- 添加目录。
- 移除目录。
- 不删除磁盘原文件。
- 目录扫描状态正常。

### Auto Play

- 默认关闭。
- 关闭时导入目录不会自动播放。
- 开启时导入完成后自动播放。
- 不会重复触发播放。

## 4. 质量要求

- 运行 TypeScript 检查。
- 运行 ESLint。
- 运行相关 Vitest。
- 如果项目有 Playwright 测试，针对关键交互补充必要测试。
- 修复本次改动引入的问题。
- 不要为了追求测试数量添加无意义的冒烟测试。
- 不要顺便重构无关模块。
- 不要通过关闭类型检查、忽略错误或添加大量 any 来绕过问题。

## 5. 最终报告

列出：

1. 最终修改文件。
2. 各功能的实现情况。
3. 新增依赖及其必要性。
4. 测试命令和结果。
5. 仍然存在的问题。
6. 需要人工验证的 Electron/KEM 宿主行为。

只有实际验证通过的内容才能标记为完成。