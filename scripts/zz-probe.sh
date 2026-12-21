#!/bin/sh
dev=$(ls /sys/block | grep nvme | head -1)
now() { cut -d' ' -f1 /proc/uptime; }
io() { awk '{print $1, int($3/2048), $5, int($7/2048)}' /sys/block/$dev/stat; }
timed() {
  name=$1; shift
  b=$(io); s=$(now); "$@" > /dev/null 2>&1; code=$?; e=$(now); m=$(io); sync; z=$(now); a=$(io)
  echo "$b $m $a $s $e $z" | awk -v n="$name" -v c=$code '{printf "%s: exit %d, %.1f s, %.1f s with sync | meanwhile %d reads %d MB, %d writes %d MB | in all %d writes %d MB\n", n, c, $14-$13, $15-$13, $5-$1, $6-$2, $7-$3, $8-$4, $11-$3, $12-$4}'
}
echo "--- facts"
echo "up $(now) s, reads MB writes MB: $(io)"
stat -f /
grep ' / ' /proc/mounts
tail -n +1 /proc/fs/jbd2/*/info /proc/fs/ext4/*/options
tail -n +1 /sys/block/$dev/queue/scheduler /sys/block/$dev/queue/read_ahead_kb /sys/block/$dev/queue/nr_requests /sys/block/$dev/queue/max_sectors_kb /sys/block/$dev/queue/write_cache
tail -n +1 /proc/sys/vm/dirty_ratio /proc/sys/vm/dirty_background_ratio
grep -l lazyinit /proc/*/comm
git --version
nproc
echo "--- times"
timed "sync" true
for workers in 1 0 1 0; do
  for folder in /tmp /dev/shm; do
    timed "checkout into $folder, workers $workers" env GIT_CONFIG_VALUE_0=$workers git worktree add --detach $folder/probe-$workers-$(now) HEAD
  done
done
timed "node" node -e 0
timed "install in test" sh -c 'cd test && bun install --ignore-scripts'
tail -n +1 /proc/fs/jbd2/*/info
exit 1
