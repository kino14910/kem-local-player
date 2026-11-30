# Task 2：音乐目录管理 Dialog

将目前的「添加音乐文件夹」功能升级为「管理音乐目录」，使用 Bits UI Dialog + Tailwind CSS 4 实现。

参考：

- Dialog：https://www.bits-ui.com/docs/components/dialog
- Tailwind CSS 4：https://tailwindcss.com/docs

## 1. 开始前审查

先检查：

- 当前添加音乐文件夹的 UI 和实现逻辑。
- 文件夹选择 API 和 Electron/KEM 宿主提供的文件系统能力。
- 音乐目录的数据结构和持久化方式。
- 目录扫描、歌曲导入和重复文件处理逻辑。
- 当前项目的 Dialog、Portal 和样式注入方式。

不要假设可以直接调用浏览器文件系统 API。必须沿用当前项目已有的宿主 API。

## 2. 功能调整

将原来的「添加音乐文件夹」入口改为「管理音乐目录」。

点击后打开 Dialog，集中管理已添加的音乐目录。

Dialog 至少应支持：

- 查看已添加的音乐目录。
- 添加新的音乐目录。
- 移除已添加的音乐目录。
- 显示目录路径。
- 显示目录扫描或导入状态（如果现有 API 支持）。
- 提供清晰的空状态。
- 防止重复添加相同目录。
- 操作完成后正确更新曲库。

移除目录时需要明确区分：

- 从音乐库中移除目录。
- 删除磁盘上的原始音乐文件。

本任务只实现从音乐库移除目录，不得删除用户磁盘上的原始文件。

## 3. Dialog 实现

使用 Bits UI Dialog：

https://www.bits-ui.com/docs/components/dialog

要求：

- 使用 Bits UI Dialog 的组合式 API。
- 使用 Tailwind CSS 4 实现视觉样式。
- 不使用 Skeleton 的原生 HTML Dialog 示例替代 Bits UI Dialog。
- 正确处理打开、关闭、Escape 和焦点管理。
- 合理处理 Portal。
- 不要引入第二套 Dialog 库。

## 4. 架构要求

尽量将目录管理 UI 提取为独立组件，例如：

```
MusicDirectoryDialog.svelte
```

不要把全部目录管理逻辑继续堆积在 `PlayerMain.svelte`。

通过 Props 和回调与父组件通信，沿用当前项目的状态管理方式。

如果需要修改现有目录管理服务，可以修改对应业务模块，但不要重复实现文件夹扫描和音乐元数据读取。

注意：本任务与 PlaylistView 重构并行执行，不要修改 PlaylistView 或其内部表格实现。

## 5. 测试

验证：

- Dialog 正常打开和关闭。
- 添加目录。
- 重复目录处理。
- 移除目录。
- 移除目录不会删除磁盘文件。
- 目录扫描失败和权限错误处理。
- 空目录和无音乐文件目录处理。
- 目录变更后曲库状态正确更新。

## 6. 交付

报告：

1. 修改和新增的文件。
2. Dialog 的 Props 和回调接口。
3. 音乐目录的数据流。
4. 文件夹选择和扫描使用的宿主 API。
5. 测试结果。
6. 主 Agent 需要完成的集成工作。

不要修改自动播放设置、PlaylistView 或搜索功能。