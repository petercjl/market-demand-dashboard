# 市场需求分析看板

仓库包含看板、取数 API 和后台登录三个独立入口。看板服务提供页面和只读查询入口，取数服务维护浏览器会话并查询数据源。同一台服务器上的两个服务默认以同一系统用户运行，通过仅该用户可访问的 Unix socket 通信。后台登录在管理员的 Mac 上运行，通过 SSH 连接服务器。

| 目录 | 服务 | 启动 | 重启 |
|---|---|---|---|
| [services/dashboard](./services/dashboard) | 市场需求分析看板 | `./services/dashboard/start.sh` | `./services/dashboard/restart.sh` |
| [services/data](./services/data) | 取数 API 与登录会话 | `./services/data/start.sh` | `./services/data/restart.sh` |
| [services/admin-login](./services/admin-login) | Mac 后台登录及服务器验证窗口配置 | `./services/admin-login/start.sh` | `./services/admin-login/restart.sh` |

后台登录的 Mac 安装、SSH 配置和服务器验证窗口部署见 [后台登录部署说明](./services/admin-login/README.md)。

## 新服务器部署

使用 Node.js 22 或更新版本及 Bash。取数服务还需要支持 DevTools pipe 的 Chrome 或 Chromium，以普通系统用户运行。两个服务均无 npm 依赖。

1. 克隆仓库到稳定目录。准备真实的 `workbench-query-config.json` 和 `workbench-source-templates.json`，以 `0600` 权限放入 `~/.config/market-insights/`，或在取数服务环境文件里指定其绝对路径。实际配置、登录资料和密钥由部署环境维护。
2. 在 Linux 上为需要运行的服务单独安装 systemd 用户单元。安装脚本会使用当前 Node.js 的绝对路径。使用其他 Node.js 路径时通过 `NODE_BIN` 指定。

   ```sh
   ./deploy/install-service.sh data
   ./deploy/install-service.sh dashboard
   ```

3. 按需要创建环境文件，然后运行表格里的启动脚本。安装会启用用户单元；需要服务器启动后在无用户登录的情况下运行时，为部署账号启用 systemd linger。现有同名单元由安装脚本保留。

   | 环境文件 | 可配置项 |
   |---|---|
   | `~/.config/market-insights/dashboard.env` | `MARKET_DASHBOARD_HOST` 默认为 `127.0.0.1`，`MARKET_DASHBOARD_PORT` 默认为 `18776`。 `MARKET_API_SOCKET` 默认为状态目录下 `business-api/api.sock` |
   | `~/.config/market-insights/data.env` | `WORKBENCH_QUERY_CONFIG` 和 `WORKBENCH_SOURCE_TEMPLATES` 指定报表配置；`MARKET_CHROME_BIN` 指定浏览器；`MARKET_CHROME_MODE` 可设为 `headless` 或 `windowed`；`BUSINESS_API_STATE` 和 `BUSINESS_API_SOCKET` 可覆盖状态目录和 socket |

   配置目录遵循 `XDG_CONFIG_HOME`，状态目录遵循 `XDG_STATE_HOME`，默认为 `~/.local/state`。如果改了取数服务 socket 路径，记得同步设置看板的 `MARKET_API_SOCKET`。

每个目录的 `run.sh` 可直接以前台模式运行，适用于容器或没有 systemd 的环境，所需配置由进程环境传入。看板和取数 API 分别提供自己的 `/health`。看板服务可以独立启动和查看页面，业务数据需要取数服务及有效的上游会话。

服务器登录由取数服务自己的 `POST /api/v1/source/login` 处理。管理员通过受控入口或 SSH 私有通道提交 JSON 字段 `account`、`password`，并带上 `X-Business-Login: account-form`。登录会话保存在取数服务自己的浏览器资料目录。无显示环境时默认使用无头模式；遇到上游人工验证时使用带显示环境的 `windowed` 模式。现有 Mac 管理入口和线上公开端口属于当前站点的部署配置。

取数服务启动后会尝试在 15 秒时检查一次会话。有成功请求时，下一次心跳推迟至空闲满 15 分钟。探测只查询可用统计日期。日志 `[session-heartbeat] ok` 表示探测成功。`probe_unavailable` 表示暂时无法探测。`login_required_unconfirmed` 会在 1 分钟后复核，连续两次要求登录才记录 `login_required`。管理员可通过 Mac 后台入口重新登录。

自动登录可通过取数服务的 `BUSINESS_API_LOGIN_FILE` 启用，其值是服务器上凭据文件的绝对路径。JSON 文件包含 `account` 和 `password` 两个字符串，由取数服务运行用户持有，权限为 `0600` 或 `0400`。文件放在代码仓库之外。进程在每次确认会话失效后最多自动尝试一次，成功后恢复正常心跳。遇到安全验证或账号被拒绝时，请通过 Mac 后台入口处理。日志只记录结果。

## GitHub 更新与发布

标准安装从固定检出目录运行，推送后通过 SSH 更新检出目录，然后执行对应服务的重启脚本。可以分别发布和重启两个服务。

现有服务器通过私有仓库的只读部署密钥拉取。它使用独立的运行目录，继续走已有的版本发布脚本。

```sh
cd "$HOME/.local/share/market-dashboard-repo"
git fetch origin main
git merge --ff-only origin/main
bash deploy/market-dashboard.sh dashboard HEAD
# 需要单独发布取数服务时执行
bash deploy/market-dashboard.sh api HEAD
```

发布脚本按指定提交安装代码、备份当前版本、重启对应服务并检查健康状态。检查失败时恢复上一份文件。当前服务器的 systemd 与端口转发配置存档在 `deploy/existing-server/`。

## 产品与接口

- [需求分析工作台-设计预览.html](./需求分析工作台-设计预览.html) 用示意数据预览交互。
- [产品需求分析-功能盘点.md](./产品需求分析-功能盘点.md) 记录功能范围。
- [产品需求分析-接口手册.md](./产品需求分析-接口手册.md) 记录已验证的上游请求、字段映射和请求模板位置。

看板采用可拖宽、可折叠的词根、搜索词和商品列表三栏。词根和搜索词按日期及类目查询，商品列表按类目查询并显示源报表的统计日期。三栏各自分页。
