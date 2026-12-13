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
  read -rp '公网域名（不含协议和端口）: ' domain
  read -rp '验证码 SMTP 主机名: ' host
  read -rp 'SMTP 端口 [465，或 587]: ' port
  read -rp 'SMTP 用户名: ' user
  read -rsp 'SMTP 密码或授权码（输入不显示）: ' password
  printf '\n'
  read -rp '验证码发件邮箱 [默认同用户名]: ' from
  read -rp '允许追踪的链接域名（可留空，多个用英文逗号）: ' links
  temp=$(mktemp .env.install.XXXXXXXX)
  trap 'rm -f -- "$temp"' EXIT
  printf '%s\n' "$domain" "$host" "${port:-465}" "$user" "$password" "${from:-$user}" "$links" |
    docker run --rm -i --network none -v "$PWD/init.mjs:/init.mjs:ro" node:24-bookworm-slim node /init.mjs --stdin "$@" > "$temp"
  unset password
  grep -q '^ADMIN_TOTP=' "$temp" || fail "初始化失败"
  ln "$temp" .env || fail "已存在配置，终止安装"
  rm -f -- "$temp"
  trap - EXIT
  echo "已生成 .env，请妥善备份。后台令牌和验证器密钥为 ADMIN_TOKEN 和 ADMIN_TOTP。"
fi
[[ -f .env ]] || fail ".env 必须是普通文件"
chmod 600 .env
dc=(docker compose --env-file .env -f compose.yaml)
proxy=0
if grep -q '^COMPOSE_FILE=compose.yaml:compose.proxy.yaml' .env; then
  proxy=1
  dc+=(-f compose.proxy.yaml)
elif [[ ${1:-} == --proxy ]]; then
  fail "已有直连配置，不会自动切换。请参照 README 修改 .env"
fi
"${dc[@]}" config --quiet
echo "正在构建并启动服务，已有数据库卷和密钥将保留。"
"${dc[@]}" up -d --build --wait --wait-timeout 180
origin=$("${dc[@]}" exec -T app node -p 'process.env.PUBLIC_ORIGIN')
probe="$origin"
if (( proxy )); then
  probe=http://127.0.0.1:1763
  echo "请在宿主机 HTTPS 反向代理中将 $origin 的全部路径转发到 $probe"
fi
for ((i=0; i<30; i++)); do
  if curl -fsS --max-time 4 "$probe/health" 2>/dev/null | grep -q '"service":"activation"'; then
    echo "健康检查通过 $probe/health"
    echo "会员服务地址 $origin"
    echo "管理后台 $origin/admin/"
    exit 0
  fi
  sleep 3
done
fail "健康检查未通过。请检查 DNS、端口、证书和 docker compose logs --tail=60。数据及配置已保留。"
