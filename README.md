# 邮笺 Activation 2.0

独立的会员、兑换、设备和邮件追踪服务。Windows 和 Android 使用同一 HTTPS 根地址。无需 CRM、CRM 登录或 CRM 数据库。用户邮箱仍由客户端直接通过 IMAP 和 SMTP 收发。本服务的 SMTP 仅发送会员验证码。

## Docker 一键部署 · 1Panel 管理 HTTPS

新安装仅启动应用和 PostgreSQL。应用仅在宿主机 127.0.0.1:1763 提供 HTTP，数据库不发布端口。脚本不要求填写域名、SMTP 或证书，不申请证书，不占用 80、443 端口。

### 1. 启动服务

Linux 服务器需要 Docker Engine、Docker Compose v2.20 以上、Bash、curl 和 Docker 操作权限。已解压源码包时，进入含 compose.yaml 的目录执行 `bash deploy.sh`。也可以执行以下命令从仓库安装。

```bash
git clone https://github.com/Yangdongle668/activation.git && cd activation && bash deploy.sh
```

首次运行生成权限为 600 的 .env。通过 1Panel 文件管理在项目目录显示隐藏文件，查看 ADMIN_TOKEN 和 ADMIN_TOTP。前者用于登录，后者用于绑定身份验证器。不要把配置文件放到公开网站目录。再次执行脚本会复用配置和原数据库卷。

### 2. 在 1Panel 配置网站

1. 将专用域名解析到服务器，创建反向代理网站。代理目标填 `http://127.0.0.1:1763`，原样转发所有路径，保留 Host，覆盖 X-Forwarded-For 为客户端 IP。服务信任一层反向代理。
2. 在 1Panel 为此网站配置证书并启用强制 HTTPS。不要将 1763 端口暴露到公网。若反代在独立容器网络中，其 127.0.0.1 指向容器自身，需使用宿主机网络或连接应用的 Docker 网络后代理到 http://app:8080。
3. 访问 https://mail.example.com/health ，应返回 activation 和 version 2。将示例域名换成自己的网站域名。健康检查不检验 SMTP。

### 3. 在网页后台完成配置

打开 https://mail.example.com/admin/ 登录。后台令牌和动态码独立于会员邮箱，未配置 SMTP 时仍可登录。

#### 使用 Microsoft Authenticator

在自己的服务器私密终端中进入部署目录，运行以下命令。二维码只在终端生成，使用当前运行容器内的密钥，不会重置旧绑定。

```bash
docker compose exec -T app node src/admin-qr.mjs
```

打开 Microsoft Authenticator，点加号，选择“其他账户”，扫码添加 Youjian / Activation Admin。不要使用 Microsoft 个人账号或工作账号的验证码。二维码与 ADMIN_TOTP 等价，请勿分享或放进在线二维码工具。深色终端下若出现折行请拉宽窗口。

在 HTTPS 后台输入当前容器的 ADMIN_TOKEN 和新生成的 6 位动态码。可粘贴带空格的验证码。登录有效期为 30 分钟，刷新后保留，退出或服务重启后失效。管理会话使用安全 Cookie，请在浏览器允许本站 Cookie，反代需保留 Set-Cookie 和 Cookie。不要重复使用已成功登录的动态码。

遇到时间偏差请同步手机和宿主机时钟。若仍提示令牌不匹配，可在私密终端运行 `docker compose exec -T app printenv ADMIN_TOKEN` 核对，勿截图或转发。后台登录不使用 SMTP 邮件验证码。

#### 服务参数

- **网站与追踪**　首次自动带出当前 HTTPS 根地址，核对后点击保存。邮件内的追踪地址以保存值为准。未保存网站地址时新安装不会预留追踪。允许追踪的目标域名用英文逗号分隔，可留空关闭链接追踪。仅填写自己控制且无开放跳转、无敏感路径的站点。
- **验证码发件邮箱**　填写 SMTP 主机、加密方式、登录账号、密码或授权码、发件邮箱、自己的测试收件邮箱。465 使用隐式 TLS，587 强制 STARTTLS，均校验证书。仅发送测试不会保存。测试并保存会另发一封，SMTP 服务器接受后加密写入数据库并立即启用。请检查收件箱确认实际送达。
- **修改配置**　保留相同主机、端口与登录账号时，可留空密码沿用。更换这些参数需重新输入密码。测试失败保留原配置。服务器不会向后台返回已存密码。

### 已有服务升级

先备份数据库和 .env。旧版 activation-web-1 若因 80 端口占用启动失败，不必停止 Nginx 或释放 80。脚本只启动 db 和 app，并检查同一 Compose 项目和工作目录中镜像为 caddy:2-alpine 的旧 web 容器。已停止的旧容器不会启动，仍运行的旧 Caddy 会被停止，容器和卷均保留。不要使用 --remove-orphans 或 down -v。请在原目录执行 `git pull --ff-only && bash deploy.sh`。不要删除数据卷。通过 1Panel 配置 HTTPS，检查原追踪链接仍能访问，必要时保留旧域名和端口转发。

旧版 .env 的 SMTP_URL、MAIL_FROM、DOMAIN、PUBLIC_SUFFIX、LINK_HOSTS 仅作旧配置兼容。后台保存后数据库设置优先。迁移并验证成功后，可从 .env 中去掉这些旧值并重新部署。保留 DB_PASSWORD、APP_SECRET、ADMIN_TOKEN、ADMIN_TOTP。APP_SECRET 用于保护发信凭据及其他加密数据，必须备份。

## 操作

- 后台位于 /admin/。在身份验证器中以 Base32 导入 ADMIN_TOTP，使用 6 位、30 秒、SHA1 动态码和 ADMIN_TOKEN 进入。建议在反代同时限制 /admin/ 与 /v1/admin/ 的管理来源。不要把管理令牌填写到客户端。
- 可按原因开通、冻结、解冻、签发兑换码、撤销未兑换码、调整免费额度与试用天数、暂停新增追踪。兑换码有效期 90 天，明文只返回一次。冻结会清除登录会话。管理员操作保留 180 天。
- 客户端在邮笺会员中填写后台保存的公网 HTTPS 根地址，用验证码登录。普通收发与标准阅读回执可离线于会员服务工作。会员设备限制默认为免费 1 台，试用与 VIP 3 台。会话有效期 30 天。
- 默认试用 14 天。免费每 UTC 自然月 20 封，按信号分类保留首次记录 7 天。试用与 VIP 不设月度额度，保留 365 天。链接追踪需要试用或 VIP，单封至多 20 个合规链接。
- 追踪记录以一封邮件为单位。图片请求、链接请求、预加载、代理与扫描信号均不能证明收件人本人阅读。收件人禁用图片可能没有记录。用户须按自身业务要求告知收件人并获得相应授权。

## 接口和数据

会员接口通过 POST /v1/ 加路径访问，使用 JSON。auth/code、auth/verify 完成验证，其余会员接口使用 Bearer 会话。me、logout、unbind、trial、redeem 管理权益。

1. tracks/reserve 以 sendKey 幂等预留。digest 是会员专属盐、换行与 Message-ID 的 SHA-256。请求包含 pixel 开关及允许跳转的 links。数据库按会员加锁，未确认预留占用额度。
2. SMTP 接受后调用 tracks/confirm。可重复确认，不要因此重新发信。明确未发送可调用 tracks/cancel。未确认预留约 24 小时后释放，超时确认受剩余额度限制。
3. GET /o/ 和 /l/ 下使用带签名的随机地址。确认前信号暂存，确认后由 events 按 after 游标读取，每批最多 500 条。同一信号按五分钟固定时段去重。
4. tracks/list 分页查询。tracks/stop 停止采集，tracks/delete 停止并删除事件。为维持原链接跳转和防止重复计费，追踪映射与加密目标最多保存 365 天。停止采集后原链接在映射有效期内仍可跳转。

服务不需要邮件正文、附件、主题、收件人名单或个人邮箱密码。会员邮箱与跳转目标加密保存。应用不把原始 IP 和 User-Agent 写入事件表。反向代理、外部监控也应禁止记录跟踪路径、授权头和请求体。

## 维护

- 单实例部署，限速保存在进程内。数据库使用 PostgreSQL 17。扩容前应引入共享限速。不要直接用开发测试数据库上线。
- 定期运行 `docker compose exec -T db pg_dump -U activation -Fc activation > activation.dump`，加密保存备份，并独立保管 .env。APP_SECRET 用于加密、检索和签名，直接更换或遗失会使原数据不可用。不要向仓库提交密钥或备份。
- 升级前在隔离环境验证恢复，再拉取代码并运行 `bash deploy.sh`。不要删除生产卷。自动清理每 10 分钟运行一次。
- 本地测试使用 Node 24、`npm ci`、`npm test`，通过 PGlite 和模拟验证码测试，不发送真实邮件。真实 SMTP、DNS、TLS、备份恢复和设备联调需在目标环境验收。
