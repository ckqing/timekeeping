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
