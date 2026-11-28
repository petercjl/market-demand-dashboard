# 市场大盘后台登录

管理员在 Mac 的浏览器里填写账号和密码。登录页通过 SSH 隧道调用服务器的取数 API。如果上游要求人工验证，验证窗口通过同一隧道连接服务器浏览器。登录入口绑定 Mac 的回环地址，验证代理绑定服务器的回环地址。

## 换一台 Mac

1. 安装 Node.js 22+，克隆私有仓库到稳定目录。在新 Mac 的 OpenSSH 配置里准备服务器别名、已核对的主机公钥和非交互式公钥认证。SSH 私钥留在本机 SSH 配置或凭据管理环境中。先用 `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes <服务器别名> true` 确认连通。
2. 创建 `~/.config/market-insights/admin-login.json`。也可通过 `MARKET_ADMIN_CONFIG` 选择其他配置文件。将实际验证共享密钥通过受控渠道写入配置指向的单独文件，并设为 `0600`。两端使用同一把密钥。

   ```json
   {
     "sshTarget": "market-server",
     "remoteApiSocket": "/path/to/business-api/api.sock",
     "remoteVerificationPort": 15972,
     "localPort": 8765,
     "verificationKeyFile": "login-key"
   }
   ```

   `remoteApiSocket` 取服务器的实际 socket 路径。相对的 `verificationKeyFile` 以配置文件所在目录为基准。需要专用 SSH 配置时可加 `sshConfigFile`。选择当前 Mac 上的空闲端口。

3. 安装并启动 LaunchAgent。打开 `http://127.0.0.1:8765/login`，地址中的端口与配置一致。

   ```sh
   ./services/admin-login/install.sh
   ./services/admin-login/start.sh
   ```

   更新仓库代码或配置后运行 `./services/admin-login/restart.sh`。调试可用 `./services/admin-login/run.sh` 前台运行。启动和重启脚本只操作这个 Mac 后台登录进程。存在旧登录入口时，先选一个独立端口，或确认停用旧入口后复用原端口。

## 新服务器的验证窗口

接入已经运行取数和验证代理的服务器时，直接复用其 Unix socket、验证端口和共享密钥。新服务器需为同一部署账号准备以下环境。

1. 安装 Xvnc、xauth、OpenSSL、noVNC 和 websockify。取数服务需要 Chrome 或 Chromium。配置文件使用 `~/.config/market-insights/verification.env`，路径也遵循 `XDG_CONFIG_HOME`。
2. 验证代理默认使用 `~/.local/state/business-api/login-key`。创建一个由部署账号拥有、权限为 `0600` 的随机密钥文件，并通过安全渠道把同样的值配置到 Mac。可指定 `MARKET_VERIFY_KEY_FILE`。状态目录、显示号、Xauthority 文件、监听端口和 noVNC 静态文件路径分别通过 `MARKET_VERIFY_STATE`、`MARKET_VERIFY_DISPLAY`、`MARKET_VERIFY_XAUTHORITY`、`MARKET_VERIFY_PORT`、`MARKET_NOVNC_ROOT` 配置。
3. 安装并启动验证代理，它会启动同一账号的 Xvnc 显示。

   ```sh
   ./services/admin-login/server/install.sh
   ./services/admin-login/server/start.sh
   ```

4. 在取数服务的 `data.env` 中设置 `MARKET_CHROME_MODE=windowed`，并把 `DISPLAY`、`XAUTHORITY` 设为同一显示和授权文件。默认显示号是 `:97`。让取数服务在显示服务之后启动，可通过 systemd 用户单元的 drop-in 配置 `Wants=business-api-display.service` 和 `After=business-api-display.service`。验证桥接不需要公网端口。

更新验证代理后运行 `./services/admin-login/server/restart.sh`，它只重启验证代理。

Mac 入口转发账号与密码供取数服务登录，会话由取数服务的浏览器资料目录保存。真实 JSON 配置、验证密钥、Xauthority 文件和浏览器资料都留在部署环境。
