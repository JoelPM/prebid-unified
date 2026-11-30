#!/usr/bin/env bash
# Usage: run-cluster.sh <node|bun> <rps> [bidder counts...]  (stub must be running on :9000)
# CPU is summed over the primary and its workers (bin/loadgen-tree).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
RT=$here/../rt/node_modules/.bin
rt=$1; rps=$2; shift 2
WARMUP=${WARMUP:-20s}; DUR=${DUR:-30s}
case $rt in
  node) cmd=(node "$here/ts/cluster.ts") ;;
  bun)  cmd=("$RT/bun" "$here/ts/cluster.ts") ;;
esac
WORKERS=${WORKERS:-4} "${cmd[@]}" 2>"$here/$rt-cluster.log" &
pid=$!
trap 'pkill -P $pid 2>/dev/null || true; kill $pid 2>/dev/null || true' EXIT
sleep 3
for n in "$@"; do
  "$here/bin/loadgen-tree" -pid "$pid" -rps "$rps" -warmup "$WARMUP" -dur "$DUR" \
    -body "$here/requests/auction-$n.json" -label "$rt cluster x${WORKERS:-4} bidders=$n"
  rss=0; for p in $pid $(pgrep -P $pid); do rss=$(( rss + $(ps -o rss= -p $p) )); done
  echo "  rss_mb_total=$(( rss / 1024 ))"
done
