#!/bin/bash
# usage: warm.sh executable     which pages of the image beside it the copies of the C compiler write to
root=$(dirname "$(dirname "$(readlink -f "$0")")")
self=$(readlink -f "$1"); image=$self.ahead; cd "$root"
rm -f "$image.warm"
caches=$(mktemp -d) || exit 1
for ((i = 0; i < 5; i++)); do
  env -i XDG_CACHE_HOME="$caches" DOUGH_PUSHY=1 DOUGH_PLAIT_AFTER=0 DOUGH_SHADOWS=0 DOUGH_SHARE=1 DOUGH_TUNE=workers=2 $SETTINGS "$self" compiler/main.ts . tests/agree/abstract-alone.ts "$caches/out.c"
  for ((k = 0; k < 30; k++)); do
    [ ! -f "$caches"/*/socket.warm ] || break 2
    sleep 1
  done
done
pkill -f "$caches/"
cp "$caches"/*/socket.warm "$image.warm"; copied=$?
rm -rf "$caches"
exit $copied
