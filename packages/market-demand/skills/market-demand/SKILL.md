---
name: market-demand
description: Use the market-demand CLI to locate market categories and dates, query word-root or search-term rankings, inspect exact search-term trends, and find products by ID, title, shop, or related words. Use when asked for 需求分析、词根、搜索词、搜索词趋势 or 商品榜单 from the configured market demand service.
---

# 需求分析查询

依据用户给出的类目、日期和筛选条件查询需求分析服务，交付可追溯的排行、趋势或商品结果。

1. **确定查询类型。** 通过 CLI 的 `capabilities --json` 查看实际入口，首次查询或遇到连接问题时运行 `doctor --json`。优先使用 Skill 目录内的运行时 `node <Skill目录>/.runtime/bin/market-demand.mjs`。由包管理器直接执行时可使用已安装的 `market-demand`。
2. **确定日期和类目。** 用 `dates` 核对可用日期，用 `categories` 逐级查询。将实际类目名称按上级到下级顺序传入重复的 `--category`。类目名称里的斜杠作为原文保留。出现多个候选时，先确定用户要查的路径。榜单未指定日期时取最新可用日。
3. **执行查询。** 用 `word-roots` 查词根榜单，用 `keywords` 查搜索词和指标。可重复传入 `--root`，匹配任一指定词根。省略词根时查询当前范围内全部搜索词。用 `keyword-trend` 查询精确搜索词和所选类目路径的趋势。用 `products` 查商品，省略商品条件时按页查询当前范围内全部商品。参数细节见[命令参考](references/commands.md)。
4. **核对并交付。** 检查输出的 `scope`、分页、趋势覆盖天数及商品 `statDate`。用户只要求查看一页时读取该页。用户要求全量时按 `hasNext` 续查，记录实际页数。零条匹配可直接说明。来源失败按错误码报告，并在服务就绪或条件修正后回到原查询。

趋势缺失值用 `null` 表示。周月为已取得的日指数求和，并带有覆盖天数。展示结果时注明查询路径、统计范围与所用粒度。来源恢复、选品判断和报告策略由相应的管理员或应用流程处理。

[规划与验证记录](planning/index.html)
