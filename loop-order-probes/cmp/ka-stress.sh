#!/bin/bash
# usage: ka-stress.sh <binary> <rounds> : rounds x 12 concurrent runs of the keepalive test, under CPU load
bin=$1; rounds=$2; fail=0; total=0
for b in $(seq 1 12); do (while :; do :; done) & burners="$burners $!"; done
for r in $(seq 1 $rounds); do
  pids=""
  for j in $(seq 1 12); do (BUN_DEBUG_QUIET_LOGS=1 timeout 120 $bin test/js/node/test/parallel/test-http-agent-keepalive.js > /tmp/cmp/ka.$j.log 2>&1; echo $? > /tmp/cmp/ka.$j.code) & pids="$pids $!"; done
  wait $pids
  for j in $(seq 1 12); do total=$((total+1)); [ "$(cat /tmp/cmp/ka.$j.code)" = "0" ] || { fail=$((fail+1)); cp /tmp/cmp/ka.$j.log /tmp/cmp/ka-fail-$(basename $bin)-$total.log; }; done
done
kill $burners 2>/dev/null
echo "$(basename $bin): $fail/$total failed"
