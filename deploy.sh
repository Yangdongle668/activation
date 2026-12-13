#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
umask 077
fail(){ printf '%s\n' "$*" >&2; exit 1; }
case "$*" in ""|--proxy) ;; *) fail "用法：bash deploy.sh [--proxy]" ;; esac
command -v docker >/dev/null || fail "请安装 Docker Engine 和 Docker Compose v2"
docker info >/dev/null 2>&1 || fail "Docker 引擎未启动或当前用户没有权限"
docker compose version >/dev/null || fail "需要 Docker Compose v2"
command -v curl >/dev/null || fail "请安装 curl"
unset DOMAIN SMTP_URL MAIL_FROM LINK_HOSTS DB_PASSWORD APP_SECRET ADMIN_TOKEN ADMIN_TOTP WEB_PORT PUBLIC_SUFFIX COMPOSE_FILE COMPOSE_PROFILES
[[ ! -L .env ]] || fail "不接受 .env 符号链接"
if [[ ! -e .env ]]; then
  temp=$(mktemp .env.install.XXXXXXXX)
  trap 'rm -f -- "$temp"' EXIT
  docker run --rm --network none -v "$PWD/init.mjs:/init.mjs:ro" node:24-bookworm-slim node /init.mjs --stdout > "$temp"
  grep -q '^ADMIN_TOTP=' "$temp" || fail "初始化失败"
  ln "$temp" .env || fail "已存在配置，终止安装"
  rm -f -- "$temp"
  trap - EXIT
  echo "已生成 .env，请妥善备份。后台令牌和验证器密钥为 ADMIN_TOKEN 和 ADMIN_TOTP。"
fi
[[ -f .env ]] || fail ".env 必须是普通文件"
chmod 600 .env
dc=(docker compose --env-file .env -f compose.yaml)
"${dc[@]}" config --quiet
# Never use --remove-orphans on a shared host. Only retire our own old web service.
ids=$("${dc[@]}" ps --all --quiet)
for id in $ids; do
  details=$(docker container inspect --format '{{index .Config.Labels "com.docker.compose.service"}}|{{.Config.Image}}|{{index .Config.Labels "com.docker.compose.project.working_dir"}}|{{.State.Status}}' "$id") || continue
  IFS='|' read -r service image directory status <<< "$details"
  [[ "$service" == web && "$image" == caddy:2-alpine && "$directory" == "$(pwd -P)" ]] || continue
  case "$status" in
    running|restarting)
      echo "停止当前项目的旧版 Caddy 容器，保留容器和数据卷。"
      docker container stop "$id" >/dev/null ;;
    *) echo "当前项目的旧版 Caddy 已停止，新版不会启动它。" ;;
  esac
done
echo "正在启动邮笺服务，保留已有数据库卷和密钥。"
"${dc[@]}" up -d --build --wait --wait-timeout 180 db app
probe=http://127.0.0.1:1763
curl --noproxy '*' -fsS --retry 5 --retry-connrefused --max-time 5 "$probe/health" | grep -q '"service":"activation"' || fail "健康检查失败，请检查 docker compose ps 和日志。"
echo "本机健康检查通过 $probe/health"
echo "在 1Panel 中给网站配置 HTTPS 并将全部路径反向代理到 $probe"
echo "通过网站 /admin/ 登录，设置公网地址、链接域名和验证码发件邮箱。"
