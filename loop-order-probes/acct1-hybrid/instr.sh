#!/bin/bash
# usage: instr.sh <script> <N1> <N2> : user instructions of the main thread per iteration, 5 runs each, main vs PR
s=$1; n1=$2; n2=$3
for b in rel-main2 rel-pr2c; do
  vals=""
  for i in 1 2 3 4 5; do
    a=$(/tmp/probe-cpc/istat -t /tmp/bun-$b $s $n1 2>&1 | tail -1 | sed 's/.*= //')
    c=$(/tmp/probe-cpc/istat -t /tmp/bun-$b $s $n2 2>&1 | tail -1 | sed 's/.*= //')
    vals="$vals $(python3 -c "print(round(($c-$a)/($n2-$n1),1))")"
  done
  echo "$s $b:$vals"
done
