#!/bin/bash
# usage: one.sh <label> <file> ; binary is /tmp/bun-<label>. Writes /tmp/cmp/<label>/<slug> = exit code + failing test names.
# The test runs in its own session; whatever it leaves behind is killed.
label=$1; f=$2; bin=/tmp/bun-$label; slug=$(echo "$f" | tr / _); mkdir -p /tmp/cmp/$label
full=/tmp/cmp/$label/$slug.full; pidf=/tmp/cmp/$label/$slug.pid
case "$f" in
  *.test.*) args="test $f"; t=${T:-300} ;;
  *) args="$f"; t=${T:-120} ;;
esac
cd /workspace/bun
BUN_DEBUG_QUIET_LOGS=1 setsid bash -c "echo \$\$ > $pidf; exec timeout -k 5 $t $bin $args" > $full 2>&1 < /dev/null
code=$?
kill -9 -- -$(cat $pidf) 2>/dev/null; rm -f $pidf
{ echo "exit $code"; grep -E "^\(fail\)" $full | sed -E "s/ \[[0-9.]+m?s\]$//" | sort -u; } > /tmp/cmp/$label/$slug
tail -40 $full > /tmp/cmp/$label/$slug.log; rm -f $full
