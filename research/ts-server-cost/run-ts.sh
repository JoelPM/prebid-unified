#!/usr/bin/env bash
# Usage: run-ts.sh <runtime: node|bun|deno> [rps] [bidder counts...]
# Assumes the stub is running on :9000. Starts auction.ts on :8000 under the runtime, sweeps, reports RSS.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
RT=$here/../rt/node_modules/.bin
rt=$1; rps=${2:-1000}; shift 2 || true
counts=${*:-1 3 5 10}
WARMUP=${WARMUP:-20s}; DUR=${DUR:-30s}
case $rt in
  node) cmd=(node "$here/ts/auction.ts"); ver=$(node -v) ;;
  bun)  cmd=("$RT/bun" "$here/ts/auction.ts"); ver=bun-$("$RT/bun" --version) ;;
  deno) cmd=("$RT/deno" run -A "$here/ts/auction.ts"); ver=$("$RT/deno" --version | head -1) ;;
esac
"${cmd[@]}" 2>"$here/$rt.log" &
pid=$!
trap 'kill $pid 2>/dev/null || true' EXIT
sleep 2
for n in $counts; do
  "$here/bin/loadgen" -pid "$pid" -rps "$rps" -warmup "$WARMUP" -dur "$DUR" \
    -body "$here/requests/auction-$n.json" -label "$rt ($ver) bidders=$n"
  echo "  rss_mb=$(( $(ps -o rss= -p $pid) / 1024 ))"
done
