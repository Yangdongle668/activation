# 邮笺 · CRM 邮件打开追踪扩展

把扩展安装到现有 NestJS CRM 后端，复用 EmailTrackingService.classifyUserAgent 和 PostgreSQL。Windows 1.5.6 和 Android 0.3.2 继续使用本机 SMTP 和 IMAP，无需登录 CRM。此版本只回传图片请求记录，不代发邮件，不添加 CRM 客户、邮件或商机，不改写链接。

## 安装与部署

1. 准备现有 CRM 后端源码，确认包含 EmailsModule、EmailTrackingService、PrismaService、ConfigService、定时任务模块和全局 /api 前缀。在干净分支运行 `node crm/install.mjs /path/to/CRM/backend`。脚本写入控制器和迁移，更新 EmailsModule 和 Prisma schema，不连接数据库。
2. 在 CRM/backend 检查变更，运行 `npx prisma validate`、`npx prisma generate` 和 `npm run build`。先在测试库验证；生产发布前备份数据库并检查待执行迁移。按现有发布流程执行 `npx prisma migrate deploy` 后再启动新版服务。不要使用 reset。
3. 每个用户生成独立密钥。可用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 在受信任的终端本地生成。用密钥管理工具向后端注入 YOUJIAN_TRACK_KEYS，多个 64 位小写十六进制密钥用英文逗号分开，最多 100 个。缺省关闭。不要使用 CRM 登录密码或 JWT 密钥，不要把密钥放进仓库或网页前端。
4. 通过 HTTPS 暴露 /api/youjian/o/ 和 /api/youjian/events。反向代理须透传 Authorization，关闭相关 URL 和请求头日志，关闭缓存并设置限流。检查服务对外可达，不能被统一登录页拦截。仅事件读取需要专用密钥。
5. Windows 在邮箱设置 → 发件追踪与回执，勾选“使用 CRM 追踪接口”。安卓在邮箱设置 → 发件追踪。填写 HTTPS 根域名及分配给自己的专用密钥，验证保存。发信时主动勾选追踪。用本人有权使用的测试收件箱验证。不同客户端只关联各自本机发出的邮件，暂不跨端同步发件映射。

## 工作原理与限制

发信端用随机邮件 ID 和 HMAC-SHA256 生成签名图片 URL，无需事先上传邮件。服务器验证签名，按密钥摘要隔离事件。已知代理、机器、预取与未确认请求分别记录，五分钟固定时间段内同类请求去重。只保存密钥摘要、随机标识、事件时间、来源分类、时间桶与序号。事件在 90 天后不可查询，定时清理。

客户端运行中约每 30 秒拉取一次。每次最多 500 条，按游标继续。没有打开信号不表示未读，图片请求也不能证实本人阅读。标准阅读回执由客户端本地匹配。多人收件仅按整封统计。建议向收件人说明图片加载记录，并尊重不追踪选择。

移除某个密钥并重启即可撤销对应的写入和读取权限，也会停止该密钥签发的历史图片地址。若需恢复旧版 CRM，先停止追踪并回滚应用，保留新表及迁移记录。不要删除原 CRM 业务表。

## 本地测试

安装扩展并准备 CRM/backend 的开发依赖和 Prisma Client 后，在本仓库临时安装测试依赖 `npm install --no-save --package-lock=false @electric-sql/pglite`。运行 `node crm/smoke.cjs /path/to/CRM/backend`，可附加邮笺项目路径作为第二个参数验证 Windows 客户端回传。测试使用本机回环地址、随机密钥和内存数据库，SQL 通过测试适配器调用，不连接生产数据库。
