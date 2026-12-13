# 邮笺 Activation 2.0

独立的会员、兑换、设备和邮件追踪服务。Windows 和 Android 使用同一 HTTPS 根地址。无需 CRM、CRM 登录或 CRM 数据库。用户邮箱仍由客户端直接通过 IMAP 和 SMTP 收发。本服务的 SMTP 仅发送会员验证码。

## 部署一个实例

准备专用域名，DNS 指向服务器，开放 TCP 80、443，安装 Docker Compose v2。默认由 Caddy 自动签发证书。不要公开数据库或应用端口。已有反代时请调整 web 容器和代理信任设置。当前应用只信任一层代理。

```sh
git clone https://github.com/Yangdongle668/activation.git
cd activation
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/work" -w /work node:24-bookworm-slim node init.mjs
# 已安装 Node 24 时也可以直接执行 node init.mjs
chmod 600 .env
```

编辑 .env 中的四个空值，其余值保持生成结果。初始化脚本拒绝覆盖现有文件。

| 变量 | 内容 |
| --- | --- |
| DOMAIN | 例 mailcloud.example.com，仅小写域名，不带协议或路径 |
| SMTP_URL | 例 smtps://user%40example.com:password@smtp.example.com:465 或 smtp://user%40example.com:password@smtp.example.com:587，用户名与密码分别进行 URL 编码。465 直接 TLS，587 强制 STARTTLS |
| MAIL_FROM | 服务商已验证的验证码发件邮箱 |
| LINK_HOSTS | 可留空关闭链接追踪。填写自己控制的 HTTPS 目标主机名，以英文逗号分隔。只允许无开放跳转、无敏感路径的站点 |

```sh
docker compose config --quiet
docker compose up --build -d
docker compose ps
curl -fsS https://mailcloud.example.com/health
```

将示例域名替换成实际域名。健康检查应返回 activation 和 version 2。首次启动自动创建表。用自己的测试邮箱验证验证码送达和回执。不要用客户邮箱测试。

## 操作

- 后台位于 /admin/。在身份验证器中以 Base32 导入 ADMIN_TOTP，使用 6 位、30 秒、SHA1 动态码和 ADMIN_TOKEN 进入。建议在反代同时限制 /admin/ 与 /v1/admin/ 的管理来源。不要把管理令牌填写到客户端。
- 可按原因开通、冻结、解冻、签发兑换码、撤销未兑换码、调整免费额度与试用天数、暂停新增追踪。兑换码有效期 90 天，明文只返回一次。冻结会清除登录会话。管理员操作保留 180 天。
- 客户端在邮笺会员中填写 https://mailcloud.example.com ，用验证码登录。普通收发与标准阅读回执可离线于会员服务工作。会员设备限制默认为免费 1 台，试用与 VIP 3 台。会话有效期 30 天。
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
- 升级前在隔离环境验证恢复，再拉取代码并运行 `docker compose up -d --build`。不要删除生产卷。自动清理每 10 分钟运行一次。
- 本地测试使用 Node 24、`npm ci`、`npm test`，通过 PGlite 和模拟验证码测试，不发送真实邮件。真实 SMTP、DNS、TLS、备份恢复和设备联调需在目标环境验收。
