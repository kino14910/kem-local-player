# Task 4：音乐曲库搜索功能

为当前音乐播放器添加搜索功能，支持在曲库中快速查找歌曲。

## 1. 开始前审查

检查：

- 当前歌曲数据结构和元数据字段。
- Playlist 的数据来源。
- 当前是否已有搜索、过滤或查询逻辑。
- 曲库数据量和虚拟化需求。
- 项目现有的输入框、图标和 UI 组件使用方式。

不要引入新的搜索引擎或状态管理库。

## 2. 搜索范围

优先支持以下字段：

- 歌曲名称。
- 艺术家。
- 专辑名称。
- 文件名。

如果当前数据结构还提供其他适合搜索的字段，可以在不增加明显复杂度的前提下扩展。

要求：

- 不区分大小写。
- 支持部分匹配。
- 空查询时显示完整曲库。
- 搜索无结果时显示明确的空状态。
- 输入内容变化后及时更新结果。
- 清空搜索后恢复完整曲库。

不要修改歌曲原始数据。

## 3. UI

将搜索 UI 提取为独立组件，例如：

```
PlaylistSearch.svelte
```

要求：

- 使用 Svelte 5 Runes。
- 使用 Tailwind CSS 4。
- 优先复用当前项目已有的 Skeleton、Bits UI 和图标。
- 输入框应具有清空操作。
- 合理处理空输入、焦点和键盘操作。
- 不要为了搜索功能额外引入 UI 组件库。

## 4. 与 PlaylistView 的接口约定

PlaylistView 由另一个 Agent 负责实现。

请不要直接修改 PlaylistView 或 `PlayerMain.svelte`。

提供一个清晰的搜索接口，例如：

`PlaylistSearch`：

- 接收当前搜索值。
- 通过回调向父组件通知搜索值变化。

`PlaylistView`：

- 由主 Agent 将搜索值传入 `searchQuery`。
- 负责根据搜索值过滤表格数据。

建议接口形式：

```
interface PlaylistSearchProps {
	value?: string
	onValueChange?: (value: string) => void
}

interface PlaylistViewProps {
	searchQuery?: string
}
```

这是接口建议，实际实现可以遵循项目现有的类型和组件约定，但必须保证两个组件可以无额外依赖地集成。

另外，可以提供独立的搜索工具函数，例如：

```
searchTracks(tracks, query)
```

要求：

- 不修改输入数组。
- 不修改歌曲对象。
- 空查询返回全部数据。
- 搜索逻辑可独立测试。

不要在搜索组件和 PlaylistView 中重复实现过滤逻辑。

## 5. 性能

- 避免每次无关状态更新都重复执行搜索。
- 结合 Svelte 5 `$derived` 或项目已有的数据流实现。
- 不要引入复杂的搜索索引系统。
- 如果普通字符串匹配已经满足需求，不要引入 Fuse.js 等额外依赖。
- 搜索结果必须能与 PlaylistView 的排序、Selection 和 Virtualization 正确配合。

## 6. 测试

验证：

- 歌曲名称搜索。
- 艺术家搜索。
- 专辑搜索。
- 文件名搜索。
- 大小写不敏感。
- 部分匹配。
- 空查询。
- 无结果。
- 清空搜索。
- 搜索结果与表格排序、选择和虚拟化之间的兼容性。

## 7. 交付

报告：

1. 修改和新增的文件。
2. 搜索组件的 Props 和回调。
3. 搜索工具函数接口。
4. 支持搜索的字段。
5. 测试结果。
6. 与 PlaylistView 的集成方式。

不要修改 PlaylistView、PlayerMain.svelte、自动播放设置和目录管理 Dialog UI。