#!/bin/bash
cd /workspace/bun; pidf=/tmp/turns-pid.$$
BUN_TURN_COUNTS=/tmp/turns setsid bash -c "echo \$\$ > $pidf; exec timeout -k 5 240 /tmp/bun-rel-instr test $1" > /dev/null 2>&1 < /dev/null
kill -9 -- -$(cat $pidf) 2>/dev/null; rm -f $pidf
