#!/usr/bin/env bash
# 查询 Analytics Engine（自动读 .dev.vars 凭据）
# 用法:
#   ./scripts/query.sh            # Top 10（近 7 天）
#   ./scripts/query.sh raw        # 最近 20 条原始记录
#   ./scripts/query.sh "SELECT ..."  # 任意 SQL
set -euo pipefail

DEV_VARS="$(cd "$(dirname "$0")/.." && pwd)/.dev.vars"
if [ ! -f "$DEV_VARS" ]; then
  echo "缺少 .dev.vars，参考 .dev.vars.example 创建" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1090
source "$DEV_VARS"
set +a

: "${ACCOUNT_ID:?在 .dev.vars 里配置 ACCOUNT_ID}"
: "${ANALYTICS_TOKEN:?在 .dev.vars 里配置 ANALYTICS_TOKEN}"

API="https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/analytics_engine/sql"

case "${1:-top}" in
  top)
    QUERY="SELECT blob1 AS name, SUM(_sample_interval) AS views FROM cjpkg_badge_views WHERE timestamp > NOW() - INTERVAL '7' DAY GROUP BY blob1 ORDER BY views DESC LIMIT 10"
    ;;
  raw)
    QUERY="SELECT timestamp, blob1 AS name, blob2 AS metric, index1 FROM cjpkg_badge_views ORDER BY timestamp DESC LIMIT 20"
    ;;
  *)
    QUERY="$1"
    ;;
esac

curl -s "$API" \
  --header "Authorization: Bearer $ANALYTICS_TOKEN" \
  --data "$QUERY"
echo
