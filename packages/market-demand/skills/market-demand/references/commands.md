# 查询命令

所有数据操作均为只读。通过 `MARKET_DEMAND_API_URL` 配置服务根地址。仅当部署方提供访问令牌时设置 `MARKET_DEMAND_TOKEN`，远程令牌访问使用 HTTPS。安装与上游会话管理独立。

| 命令 | 条件与结果 |
| --- | --- |
| `dates` | 返回 `minDate` 和 `maxDate` |
| `categories` | 省略 `--category` 列出一级类目。传一至两个父级名称，列出下一层 |
| `word-roots` | 查询全部词根排行，可用 `--search` 匹配词根 |
| `keywords` | 可重复传 `--root`，匹配任一词根。省略词根时查询全部，可叠加 `--search` |
| `keyword-trend` | 传精确 `--keyword`，指标为 `search`、`click`、`payment`，粒度为 `day`、`week`、`month` |
| `products` | 可用 `--id` 精确查商品 ID，`--search` 匹配商品 ID、标题或店铺，重复 `--term` 匹配任一关联词。省略筛选时查询全部商品 |

三个榜单支持 `--page` 和 `--page-size`，默认第 1 页、每页 50 条，最多 100 条。榜单、类目及趋势支持 `--date YYYY-MM-DD` 或成对传入 `--start`、`--end`。趋势默认从最新可用日向前查询至多 30 天，默认指标是搜索指数，粒度为日。类目以路径传入，查询结果在 `scope.category` 中回显。

```shell
market-demand categories --category '3C数码配件' --category '手机配件' --json
market-demand keywords --category '3C数码配件' --root '手机' --root '充电' --page 2 --json
market-demand products --category '3C数码配件' --page 2 --json
market-demand keyword-trend --category '3C数码配件' --category '手机配件' --category '手机保护套/壳' --keyword '手机壳' --date 2026-11-26 --json
```

趋势周期按自然日、周一至周日或自然月计算。`coveredDays` 是取到数值的天数，`expectedDays` 是该自然周期的天数。首尾周期可能只覆盖查询区间的一部分。商品的成交统计期看每行的 `statDate`。精确 ID 应以字符串保留。

使用 `--json` 可获得统一的 `schemaVersion`、`ok` 与结果。失败时退出码为非零，`error.code` 给出原因。遇到 `SOURCE_LOGIN_REQUIRED` 由管理员恢复上游会话。遇到 `SOURCE_UNAVAILABLE` 或 `API_TIMEOUT` 可稍后重试，仍失败时保留错误信息。遇到 `API_CONTRACT_MISMATCH` 时核对服务版本和对应数据能力。
