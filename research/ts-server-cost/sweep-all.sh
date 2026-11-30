#!/usr/bin/env bash
# Full sweep: each runtime at 1,000 rps over 1/3/5/10 bidders, a rerun of 5/10, and 2,000 rps at 5/10.
here=$(cd "$(dirname "$0")" && pwd)
pkill -f 'ts/auction.ts' || true
pkill -f 'bin/loadgen' || true
sleep 1
out=$here/results/ts-sweep.txt
: > "$out"
for rt in node bun deno; do
  "$here/run-ts.sh" $rt 1000 1 3 5 10 2>&1 | grep -v '^auction' >> "$out"
  LABEL=rerun "$here/run-ts.sh" $rt 1000 5 10 2>&1 | grep -v '^auction' | sed 's/^/rerun /' >> "$out"
  "$here/run-ts.sh" $rt 2000 5 10 2>&1 | grep -v '^auction' | sed 's/^/2000rps /' >> "$out"
done
echo DONE >> "$out"
