#!/bin/bash
# usage: measure.sh <binary> <script> : epoll waits of the main thread per round trip, from N=200 and N=2200
bin=$1; s=$2
c() { ./sc $bin $s $1 2>&1 | grep "(main)" | sed -E 's/.*epoll zero-timeout=([0-9]+) \(returned events: [0-9]+\) finite-timeout=([0-9]+) no-timeout=([0-9]+).*/\1 \2 \3/'; }
read z1 f1 b1 <<< "$(c 200)"; read z2 f2 b2 <<< "$(c 2200)"
python3 -c "print('%.2f total (zero %.2f, finite %.2f, blocking %.2f)' % ((($z2+$f2+$b2)-($z1+$f1+$b1))/2000, ($z2-$z1)/2000, ($f2-$f1)/2000, ($b2-$b1)/2000))"
