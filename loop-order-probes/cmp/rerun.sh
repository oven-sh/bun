#!/bin/bash
# usage: rerun.sh <labelA> <labelB> <listfile> [n]: run each file n times on both, sequentially; print pass counts
a=$1; b=$2; n=${4:-3}
while read f; do
  pa=0; pb=0
  for i in $(seq 1 $n); do
    /tmp/cmp/one.sh $a "$f"; head -1 /tmp/cmp/$a/$(echo "$f" | tr / _) | grep -q "exit 0" && pa=$((pa+1))
    /tmp/cmp/one.sh $b "$f"; head -1 /tmp/cmp/$b/$(echo "$f" | tr / _) | grep -q "exit 0" && pb=$((pb+1))
  done
  flag=""; [ "$pa" != "$pb" ] && flag="  <== DIFF"
  echo "$a $pa/$n  $b $pb/$n  $f$flag"
done < "$3"
