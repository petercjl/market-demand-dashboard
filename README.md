# 市场需求分析看板

看板和数据服务在服务器上分别运行。看板通过只读查询接口展示类目数据，后台授权使用独立的管理员入口。

## 仓库内容

- `business-dashboard.html` 和 `market-dashboard.mjs` 是当前线上看板。
- `business-api.mjs` 和 `yuce-provider.mjs` 是数据服务和上游适配。
- [需求分析工作台-设计预览.html](./需求分析工作台-设计预览.html) 是下一版的交互设计稿。
- [产品需求分析-功能盘点.md](./产品需求分析-功能盘点.md) 记录功能和接口规划。

服务器的报表配置、浏览器资料、登录凭据和访问密钥保存在部署环境中。设计预览使用独立的示意数据。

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
