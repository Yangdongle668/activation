# 邮笺 Activation 2.0

独立的会员、兑换、设备和邮件追踪服务。Windows 和 Android 使用同一 HTTPS 根地址。无需 CRM、CRM 登录或 CRM 数据库。用户邮箱仍由客户端直接通过 IMAP 和 SMTP 收发。本服务的 SMTP 仅发送会员验证码。

## Docker 一键部署（Linux）

需要 Docker Engine、Docker Compose v2.20 以上、Bash、curl 和 Docker 操作权限。使用独立目录，已有安装请在原目录更新，以便复用原数据库卷和 .env。无需在宿主机安装 Node 或 PostgreSQL。

### 方式一　公网 HTTPS 1763

将专用域名解析到服务器，检查 A 和 AAAA 记录。放行 TCP 1763 和 80。Caddy 在 1763 提供 HTTPS，80 用于自动签发和续期证书。端口已被占用时请选方式二。

```bash
git clone https://github.com/Yangdongle668/activation.git && cd activation && bash deploy.sh
```

若已解压源码包，在含 compose.yaml 的目录直接运行 `bash deploy.sh`。首次运行按提示输入以下内容。

1. 公网域名，例如 mailcloud.example.com，不含协议、路径或端口。
2. 验证码 SMTP 主机名、端口、账号、密码或授权码。直接输入原始密码，脚本自动编码。465 直接 TLS，587 强制 STARTTLS。
3. 已验证的发件邮箱，回车默认使用 SMTP 用户名。
4. 链接追踪允许的目标域名，可留空关闭。多个用英文逗号分隔，只填自己控制且无开放跳转、无敏感路径的站点。

脚本生成权限为 600 的 .env，创建随机独立密钥，构建镜像，启动数据库、应用和 Caddy 并检查健康状态。数据库不对外映射。客户端填写 https://mailcloud.example.com:1763 ，后台位于 https://mailcloud.example.com:1763/admin/ 。请换成实际域名。

### 方式二　已有宿主机 HTTPS 反向代理

首次安装使用以下命令，适合由宿主机上的 Nginx、宝塔等管理证书的服务器。

```bash
git clone https://github.com/Yangdongle668/activation.git && cd activation && bash deploy.sh --proxy
```

此模式仅映射 127.0.0.1:1763，不启动内置 Caddy。在已有反向代理中将专用 HTTPS 域名的所有路径转发至 http://127.0.0.1:1763 ，保留路径和 Host，覆盖 X-Forwarded-For 为真实客户端 IP。只信任一层代理。不要把本机 HTTP 端口暴露到公网。代理本身在独立容器中时，容器里的 127.0.0.1 无法访问宿主机，请改用宿主机代理或方式一。

脚本在此模式仅检查本机应用。配置反代后从外网访问 https://mailcloud.example.com/health ，应返回 activation 和 version 2。客户端填写 https://mailcloud.example.com ，后台位于 /admin/。

### 重复执行与排查

- 两种方式都可在原目录再次执行 `bash deploy.sh`，自动沿用现有 .env。不要删除 .env、数据库卷或更换项目名。不要使用 `docker compose down -v`。
- 旧安装若未设置 WEB_PORT 和 PUBLIC_SUFFIX，继续使用原 443 地址。迁移到直连 1763 时，在 .env 中加入两行 `WEB_PORT=1763` 和 `PUBLIC_SUFFIX=:1763`，放行端口后重新运行脚本。旧邮件中的链接仍指向旧地址，请保留旧地址的转发。
- 反代模式通过 .env 中的 `COMPOSE_FILE=compose.yaml:compose.proxy.yaml` 保存。直连切换到反代前先用原配置执行 `docker compose stop web`，去掉 WEB_PORT、PUBLIC_SUFFIX 并写入上述 COMPOSE_FILE 行。切换前备份配置和数据库，并同步调整客户端地址。
- 检查 `docker compose ps` 和 `docker compose logs --tail=60`。首次申请证书可能需要等待。健康检查通过后还需用自己的邮箱验证验证码送达，避免向真实客户发送测试邮件。不要公开 .env 或完整 Compose 配置。

## 操作

- 后台位于 /admin/。在身份验证器中以 Base32 导入 ADMIN_TOTP，使用 6 位、30 秒、SHA1 动态码和 ADMIN_TOKEN 进入。建议在反代同时限制 /admin/ 与 /v1/admin/ 的管理来源。不要把管理令牌填写到客户端。
- 可按原因开通、冻结、解冻、签发兑换码、撤销未兑换码、调整免费额度与试用天数、暂停新增追踪。兑换码有效期 90 天，明文只返回一次。冻结会清除登录会话。管理员操作保留 180 天。
- 客户端在邮笺会员中填写部署脚本显示的会员服务地址，用验证码登录。普通收发与标准阅读回执可离线于会员服务工作。会员设备限制默认为免费 1 台，试用与 VIP 3 台。会话有效期 30 天。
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
