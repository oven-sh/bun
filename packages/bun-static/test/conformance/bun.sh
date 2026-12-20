#!/bin/sh
# Stands for Bun in a test whose children are recorded or compiled.
directory=$PWD
found=$(cd / && /usr/bin/env -i /tmp/.run/plain /tmp/.run/child.ts "$directory" "$@" </dev/null 2>/dev/null) &&
  unset BUN_BE_BUN && exec "/tmp/.run/children/${found%% *}" --order "${found#* }"
exec /tmp/.run/plain "$@"
