#!/bin/bash
# usage: parts.sh file.c directory flags...   compiles all parts at once. What they have in common is parsed once.
file=$1; dir=$2; shift 2
rm -rf "$dir"; mkdir -p "$dir"
LC_ALL=C awk -v dir="$dir" '
  BEGIN { to = dir "/all.h" }
  /^#if IN_PART\([0-9]+\)$/ { n = substr($0, 13) + 0; if (n > 0 || begun) { close(to); begun = 1; to = dir "/" n ".c"; if (n > 0) print push > to; print "#if 1" > to; if (n > 0) parts[n] = to; next } }
  /^#pragma clang attribute push/ { push = $0 }
  { print > to }
  END { close(to); for (n in parts) { print "\nEND_OF_FUNCTIONS" >> parts[n]; close(parts[n]) } }' "$file"
cat "$dir/all.h" "$dir/0.c" > "$dir/first.c"; rm "$dir/0.c"; echo END_OF_FUNCTIONS >> "$dir/all.h"
clang "$@" -DPART=0 -c -o "$dir/0.o" "$dir/first.c" & first=$!
clang "$@" -DPART=1 -x c-header -o "$dir/all.pch" "$dir/all.h" || exit 1
ls -S "$dir"/[0-9]*.c | xargs -P "${JOBS:-16}" -I{} clang "$@" -DPART=1 -include-pch "$dir/all.pch" -c -o {}.o {} || exit 1
wait $first || exit 1
rm -f "$dir"/*.c "$dir/all.h" "$dir/all.pch"
