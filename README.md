# 市场需求分析看板

看板和数据服务在服务器上分别运行。看板通过只读查询接口展示类目数据，后台授权使用独立的管理员入口。

## 仓库内容

- `business-dashboard.html`、`workbench.mjs`、`pane-layout.mjs` 和 `market-dashboard.mjs` 是看板。
- `business-api.mjs`、`demand-filters.mjs` 和 `yuce-provider.mjs` 是数据服务和上游适配。
- [需求分析工作台-设计预览.html](./需求分析工作台-设计预览.html) 是下一版的交互设计稿。
- [产品需求分析-功能盘点.md](./产品需求分析-功能盘点.md) 记录功能和接口规划。
- [产品需求分析-接口手册.md](./产品需求分析-接口手册.md) 记录已验证的上游请求、字段映射和可重放模板位置。

服务器的报表配置、浏览器资料、登录凭据和访问密钥保存在部署环境中。设计预览使用独立的示意数据。

第一期接入统计日期、三级类目与词根需求。日期、类目和词根分组变更会立即查询。真实报表配置保存在 API 目录中的 `workbench-query-config.json`，由部署环境单独维护。数据接口为 `/api/v1/demand/options`、`/api/v1/demand/categories` 和 `/api/v1/demand/word-roots`。类目使用重复的 `category` 参数按一级到三级排序，日期参数为 `start` 和 `end`。

看板采用可拖宽、可折叠的词根、搜索词和商品列表三栏。本期搜索词和商品列表保留独立栏位，数据接口分后续阶段接入。

## 发布

从本地提交并推送到 GitHub。通过 SSH 进入部署服务器，从专用检出目录更新 `main`，再发布看板代码。

```sh
cd "$HOME/.local/share/market-dashboard-repo"
git status --porcelain
git fetch origin main
git merge --ff-only origin/main
bash deploy/market-dashboard.sh dashboard HEAD
```

发布脚本按指定提交取文件，保留现有版本，然后重启相应的 systemd 用户服务并检查接口。检查失败时恢复上一份文件并重新启动。成功发布的提交记录在 `~/.local/state/market-dashboard-deploy/`。服务器通过仓库的只读部署密钥拉取。

数据服务代码需要单独发布时，使用 `bash deploy/market-dashboard.sh api HEAD`。此操作会重启数据服务及其浏览器进程，安排在允许重新检查登录会话的时段执行。systemd 单元文件发生变更时，需单独审核并更新已安装单元。
