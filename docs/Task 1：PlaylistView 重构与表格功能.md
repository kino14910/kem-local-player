# Task 1：PlaylistView 重构与表格功能

请基于当前项目实现 PlaylistView 重构，将 `PlayerMain.svelte` 中的 Playlist 相关 UI 和逻辑提取为独立的 `PlaylistView.svelte`，并使用 `@humanspeak/svelte-headless-table` 实现表格。

## 1. 开始前审查

先检查：

- `PlayerMain.svelte` 当前 Playlist 的实现。
- 当前歌曲数据结构、播放状态和曲库数据来源。
- 现有表格、列表、排序、选择及样式实现。
- 项目使用的 Svelte 5 Runes、Tailwind CSS 4、Skeleton 和 Bits UI。
- 当前是否已经存在虚拟列表或相关依赖。

确认 `@humanspeak/svelte-headless-table` 的版本及对应版本的 API。使用 v7 的 Runes API，不要直接照搬旧版 Store API 或 v6 示例。

## 2. PlaylistView 提取

将 Playlist 从 `PlayerMain.svelte` 提取为独立组件。

要求：

- 保留现有播放列表的所有功能和视觉表现。
- 不要改变歌曲数据模型和播放逻辑。
- 保持歌曲播放、双击播放、当前播放歌曲高亮等现有交互。
- 通过明确的 Props 和回调与父组件通信。
- 避免将播放器的全局状态和业务逻辑重复实现到 PlaylistView 中。
- 使用 Svelte 5 Runes。

## 3. 使用 Svelte Headless Table

使用：

https://github.com/humanspeak/svelte-headless-table

包名：

```
@humanspeak/svelte-headless-table
```

实现以下功能：

### Resizing

- 支持拖动表头边缘调整列宽。
- 支持将单列调整为合适的大小。
- 支持将所有列调整为合适的大小。
- 检查列宽计算与横向滚动之间是否存在问题。

### Ordering

- 支持调整列顺序。
- 不要影响歌曲数据顺序。
- 调整列顺序后，表头与对应数据必须保持一致。

### Visibility

- 支持动态显示和隐藏列。
- 通过表头右键菜单管理列的可见性。
- 使用 Bits UI `ContextMenu` + `Checkbox`。
- 参考：
  - https://www.bits-ui.com/docs/components/context-menu
  - https://www.bits-ui.com/docs/components/checkbox
- 右键菜单仅绑定表头区域，不要影响歌曲行的右键操作。
- 每个可见列对应一个 CheckboxItem。
- 当前显示的列为选中状态。
- 隐藏列时应检查至少保留必要的核心列，避免出现空表格。

### Virtualization

- 使用 Svelte Headless Table 自带的 `addVirtualScroll`。
- 不要额外安装 Virtua、TanStack Virtual 或 `@humanspeak/svelte-virtual-list` 来实现同一张表格的虚拟化。
- 确认当前 v7 版本的 `addVirtualScroll` API 和类型定义。
- 正确处理滚动容器、可视区域、表格行和总高度。
- 排序、筛选、选择等操作必须作用于完整数据集，而不是仅作用于当前渲染的可视行。
- 不要为了虚拟化破坏表头、列宽和滚动行为。

### Selection

- 使用 Bits UI `Toggle` 控制多选模式的开启与关闭：
  https://www.bits-ui.com/docs/components/toggle
- 多选模式关闭时不显示行选择 Checkbox。
- 多选模式开启时显示每行的 Checkbox。
- 表头提供全选 Checkbox。
- 使用 Bits UI Checkbox：
  https://www.bits-ui.com/docs/components/checkbox
- 全选 Checkbox 必须支持 indeterminate 状态。
- 支持单独选择、全选和取消全选。
- 关闭 Selection 时清空选择状态。
- 全选范围应与当前筛选结果保持一致。
- 选择状态不能错误地与当前可视行绑定，虚拟化滚动时必须保留正确的选择状态。

## 4. 搜索接口预留

搜索功能由另一个 Agent 独立实现，因此这里不要重复实现搜索 UI。

请为 PlaylistView 预留一个清晰的搜索接口，例如：

- 接收 `searchQuery`。
- 根据搜索查询过滤歌曲。
- 过滤后正确更新表格数据、全选范围和虚拟化数据。
- 不要直接修改父组件的搜索 UI。

具体接口可以根据当前项目的 Svelte 5 代码风格调整，但需要在完成报告中明确接口名称、类型和用法。

## 5. 实现要求

- 使用当前项目已有的 Skeleton、Bits UI 和 Tailwind CSS 4。
- 不要为了实现上述功能引入重复的表格、虚拟化或状态管理库。
- 优先使用 Svelte Headless Table 已有插件。
- 不要自行重新实现已经由表格库提供的功能。
- 保留项目现有的视觉风格。
- 不要顺便重构无关模块。
- 代码注释仅使用英文，且只在必要时添加。

## 6. 测试

重点验证：

- 表格列排序、调整宽度、调整顺序和显示隐藏。
- 多选模式开关。
- 全选、部分选择和取消选择。
- 搜索过滤后的全选范围。
- 大量歌曲下的虚拟滚动。
- 虚拟滚动时选择状态是否正确保留。
- 当前播放歌曲高亮和双击播放是否正常。
- 空数据和筛选无结果状态。

不要堆积没有实际价值的冒烟测试。

## 7. 交付

完成后报告：

1. 修改和新增的文件。
2. PlaylistView 的 Props 和回调接口。
3. 使用了哪些 Svelte Headless Table 插件。
4. 各项功能的实现方式。
5. 运行了哪些测试及结果。
6. 需要主 Agent 后续集成的内容。

不要修改搜索组件、音乐目录管理 Dialog 或自动播放设置相关文件。