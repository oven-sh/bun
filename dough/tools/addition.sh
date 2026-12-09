#!/bin/bash
# usage: addition.sh out ["" | failed] [name] [niceness | alone]   compiles out.*.c, which `aot --addition` has written, with clang or with $DOUGH_CC (bun/cc)
# DOUGH_TRY: with bun/cc, a command that is run on a first build, which counts how branches go. The second is made by the counts.
# alone: there is one file, of which one process makes out.so
out=$1; name=${3:-$1}
flags="${DOUGH_CFLAGS:--O2} -w -mllvm --combiner-reduce-load-op-store-width=false -mllvm -min-jump-table-entries=10 -mllvm -x86-br-merging-base-cost=-1 -fno-math-errno -ffp-contract=off -fstack-clash-protection -fomit-frame-pointer -fvisibility=hidden -fPIC -fno-plt"
for has in avx2 fma bmi1 bmi2 abm movbe ""; do grep -qw -m1 "$has" /proc/cpuinfo || break; done
cpu=-mno-avx2; [ -n "$has" ] || cpu="-mavx2 -mfma -mbmi -mbmi2 -mlzcnt -mmovbe"
[ "$(uname -m)" = x86_64 ] || cpu=
[ "$4" = alone ] && exec clang $flags $cpu -shared -fuse-ld=lld -o "$out.so" "$out.0.c"
work=$(mktemp -d "$out.XXXXXX") && work=$(realpath "$work") || exit 1
own() { nice -n "${1:-0}" "$DOUGH_CC" "${@:2}" -w -fno-math-errno -fvisibility=hidden $cpu -shared -Wl,-z,private-names $([ -s "$out.order" ] && echo "-Wl,--symbol-ordering-file=$out.order") $([ -s "$out.last" ] && echo "-Wl,--at-the-end=$out.last") "$out".*.c $(sed "s/^/-l/" "$out.guests" 2>/dev/null); }
compile() {
  if [ -n "$DOUGH_CC" ]; then
    [ -z "$DOUGH_TRY" ] || { own "$1" -O1 -fprofile-generate="$work/counts" -o "$work/counting" && DOUGH_LOAD="$work/counting" bash -c "$DOUGH_TRY" > /dev/null 2>&1; }
    own "$1" -O2 $([ -e "$work/counts" ] && echo "-fprofile-use=$work/counts") -o "$work/done"
    return
  fi
  grep -a "^//@parts" -H "$out".*.c | while IFS=: read -r file comment; do
    rare=; [ "$(head -c 7 "$file")" = //@rare ] && rare="$DOUGH_RARE_CFLAGS"
    for ((part = 1; part < ${comment#* }; part++)); do echo "$rare -DPART=$part -o $work/${file##*/}.$part.o $file"; done
  done | nice -n "${1:-0}" xargs -P "${JOBS:-8}" -L 1 clang $flags $cpu -c && clang -shared -fuse-ld=lld -o "$work/done" "$work"/*.o $(cat "$out.guests" 2>/dev/null)
}
[ -z "$2" ] && compile "$4" && { [ -z "$3" ] || { command -p sync "$work/done" && { stat -c '%s %Y' "$work/done"; cat "$out.files"; } > "$name.files"; }; } && mv "$work/done" "$name"
failed=$?
if [ $failed = 0 ]; then rm -f "$name.failed"; else touch "$name.failed"; fi
[ -z "$3" ] || for kind in about list; do ls -t "${name%.so}".*.$kind 2>/dev/null | tail -n +3 | xargs -r rm -f; done
rm -rf "$work" "$out".*.report "$out.order" "$out.last" "$out.guests"; [ -z "$3" ] || rm -f "$out.files" "$name.busy"; [ -n "$DOUGH_KEEP" ] || rm -f "$out".*.c
exit $failed
