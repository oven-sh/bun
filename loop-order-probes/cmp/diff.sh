#!/bin/bash
# usage: diff.sh <labelA> <labelB> <listfile> : print files whose results differ
a=$1; b=$2; n=0; d=0
while read f; do slug=$(echo "$f" | tr / _); n=$((n+1)); if ! diff -q /tmp/cmp/$a/$slug /tmp/cmp/$b/$slug > /dev/null 2>&1; then d=$((d+1)); echo "== $f"; diff /tmp/cmp/$a/$slug /tmp/cmp/$b/$slug 2>&1 | grep "^[<>]" | sed "s/^</  $a:/; s/^>/  $b:/" | cut -c1-170; fi; done < "$3"
echo "compared $n files, $d differ"; echo "failing on both: $(for f in $(cat $3); do slug=$(echo "$f" | tr / _); head -1 /tmp/cmp/$a/$slug 2>/dev/null | grep -qv "exit 0" && head -1 /tmp/cmp/$b/$slug | grep -qv "exit 0" && echo x; done | wc -l)"
