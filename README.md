# 赛事计时台

手机和 PDA 使用同一个网页管理赛事。发枪、扫码完赛和结束时间均由 Go 服务端记录，MySQL 8.0 保存赛事与成绩。前端使用 Node.js 24、React 和 TypeScript 构建。

## 启动

```sh
docker compose up --build -d
```

在部署电脑上打开 `http://127.0.0.1:8080`。在局域网部署时，可以绑定宿主机所有网卡，再用 PDA 访问部署电脑的局域网 IP 和 `8080` 端口。

```sh
HTTP_BIND=0.0.0.0 docker compose up --build -d
```

访问密码由后端读取 [config.json](config.json)。内置密码用于首次启动。正式部署时，将配置复制为 `config.local.json`，设置新的 `access_password`，并在 `.env` 中设置 `ACCESS_CONFIG_FILE=./config.local.json`。确保该配置对 API 容器用户（UID 65532）可读。运行 `docker compose up -d --force-recreate api` 加载配置并清除旧会话。使用 HTTPS 反向代理时设定 `COOKIE_SECURE=true`。MySQL 通过 Compose 内部网络访问。数据库自定义密码在首次初始化数据卷前通过 `MYSQL_PASSWORD` 和 `MYSQL_ROOT_PASSWORD` 设置。

## PDA 操作

1. 登录后在「未结束」标签选择赛事，或输入名称与比赛日期创建赛事。
2. 按住红色「开始赛事」按钮满 2 秒。提前松手、滑出按钮或切到后台会取消发枪。
3. 将扫描头设为键盘模拟并发送「参赛号 + Enter」。每次扫码会立即提交，输入框自动保持焦点。提交失败可逐条重试。同一赛事内重复扫码会返回首次成绩。
4. 滑到计时页底部，点击「结束赛事」并确认。在「已结束」标签可以重新查看成绩。结果按完赛时间排序，每次加载 20 条。

比赛日期为赛事信息。枪声成绩为服务端记录的完赛时间减去发枪时间，单位为毫秒。页面中的完赛时刻统一显示为北京时间。API 启动时会为已有 MySQL 数据卷添加多赛事所需的表。首版单场接口在登录后仍可访问，原有数据存放于原表。

## 开发

使用 Node.js 24。Vite 将 `/api` 转发到本机 8080 端口的 Compose 服务。

```sh
cd web
npm ci
npm run dev
npm run build
```

## API

| 方法和路径 | 用途 |
| --- | --- |
| `GET /healthz` | 检查 API 到 MySQL 的连接 |
| `POST /api/login` | 提交 `password`，登录成功后设置会话 Cookie |
| `POST /api/logout` · `GET /api/session` | 退出或检查会话 |
| `GET /api/races` · `POST /api/races` | 查询赛事或提交 `name` 和 `date` 创建赛事 |
| `GET /api/races/{id}` | 查询赛事状态、完赛人数和服务端当前时间 |
| `POST /api/races/{id}/start` · `POST /api/races/{id}/end` | 记录发枪或结束 |
| `POST /api/races/{id}/finishes` | 提交参赛号 `bib`，返回完赛记录 |
| `GET /api/races/{id}/finishes?cursor=…` | 查询 20 条成绩，使用返回的 `next_cursor` 继续加载 |

## 发布到测试服务器

目标服务器需要 Linux、Bash、OpenSSH、Docker Compose、`curl`、`openssl` 和 `flock`。SSH 账号需要能直接执行 Docker。GitHub Actions 运行器需要能连接目标 SSH 端口，应用默认发布在服务器的 `48902` 端口。对需要从浏览器访问的部署，由服务器防火墙或 HTTPS 反向代理决定允许访问的范围。

在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 添加以下 **Repository secrets**。

| 密钥 | 内容 |
| --- | --- |
| `DEPLOY_HOST` | 测试服务器域名或 IP |
| `DEPLOY_USER` | SSH 登录账号 |
| `DEPLOY_SSH_PASSWORD` | SSH 登录密码 |
| `DEPLOY_SSH_KNOWN_HOSTS` | 已核对指纹的 OpenSSH `known_hosts` 条目 |
| `DEPLOY_APP_PASSWORD` | 首次发布时使用的网页访问密码 |

通过服务器控制台用 `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` 查看主机密钥指纹。在可信电脑上用 `ssh-keyscan -p SSH端口 -t ed25519 服务器地址` 获取对应条目，核对指纹后把整行录入 `DEPLOY_SSH_KNOWN_HOSTS`。SSH 端口非 22 时，条目的主机部分通常为 `[服务器地址]:端口`。

可在同一页面的 **Variables** 配置 `DEPLOY_SSH_PORT`（默认 `22`）、`DEPLOY_HTTP_PORT`（默认 `48902`）和 `DEPLOY_HTTP_BIND`（默认 `0.0.0.0`）。如果通过同机反向代理提供 HTTPS，可把 `DEPLOY_HTTP_BIND` 设为 `127.0.0.1`，并在服务器的共享 `.env` 中设置 `COOKIE_SECURE=true`。

首次发布时，在 **Actions → Deploy test server → Run workflow** 选择 `main`。此流程将提交归档上传到服务器，无需给服务器配置 GitHub 拉取权限。它会构建镜像、启动 Compose 服务并检查首页及 `/healthz`。部署目录为 SSH 账号的 `~/timekeeping-deploy`，每次发布使用同一个 `timekeeping-test` Compose 项目和 MySQL 数据卷。数据库密码首次自动生成。后续部署沿用 `shared/.env` 和 `shared/config.json`；如需更换网页访问密码，在服务器上更新后者并重启 API。已有成功版本时，切换失败会尝试恢复上一版 API。

也可以在有 OpenSSH、Git、Python 3 的可信电脑上设置相同环境变量，从仓库执行 `bash scripts/deploy.sh`。使用 SSH 密钥时将密钥加载到 SSH agent，并省略 `DEPLOY_SSH_PASSWORD`。凭据由运行环境注入，`.env.deploy` 已加入 Git 忽略列表。
