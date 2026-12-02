#!/usr/bin/env node
// TEMPORARY, not for merge. It measures what fills the disk of a bare macOS agent: it reads sizes and dates, and
// it changes nothing on the machine but its own files in /tmp. It runs under Node.js and imports nothing but Node.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  opendirSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const DAY = 86_400_000;
const DAYS = 40;
const now = Date.now();
const MiB = 2 ** 20;
const GiB = 2 ** 30;
const home = homedir();
const isBuildkite = process.env.BUILDKITE === "true";

const sections = {};

function group(title, expanded = false) {
  console.log(`${expanded ? "+++" : "---"} ${title}`);
}

/** Runs a shell script, prints what it prints, and keeps it for the artifact. */
function sh(title, script, { timeout = 60_000, most = 400 } = {}) {
  group(title);
  const began = Date.now();
  const { stdout, stderr, status, signal, error } = spawnSync("/bin/sh", ["-c", script], {
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * MiB,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let text = `${stdout ?? ""}${stderr ? `\n[stderr]\n${stderr}` : ""}`.trimEnd();
  if (error || signal) text += `\n[${error?.message ?? signal}]`;
  if (status) text += `\n[exit ${status}]`;
  const lines = text.split("\n");
  const shown = lines.length > most ? [...lines.slice(0, most), `... ${lines.length - most} more lines`] : lines;
  console.log(shown.join("\n"));
  console.log(`(${Date.now() - began} ms)`);
  sections[title] = lines.slice(0, 5000).join("\n");
  return stdout ?? "";
}

function metaData(...args) {
  if (!isBuildkite) return { status: 1, stdout: "" };
  return spawnSync("buildkite-agent", ["meta-data", ...args], { encoding: "utf8", timeout: 60_000 });
}

const size = bytes =>
  bytes >= GiB
    ? `${(bytes / GiB).toFixed(2)} GiB`
    : bytes >= MiB
      ? `${(bytes / MiB).toFixed(0)} MiB`
      : `${(bytes / 1024).toFixed(0)} KiB`;
const day = ms => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

// ---------------------------------------------------------------------------------------------------------------
// More jobs than hosts ask for the same agents. A job that lands on a host that another job of this build has
// measured waits, so that the last job is left for the host that was busy.

const host = hostname().replace(/\.local$/, "");
const hostGroup = process.env.DISK_PROBE_GROUP || "local";
const expectedHosts = Number(process.env.DISK_PROBE_HOSTS || "1");
if (isBuildkite && metaData("exists", `disk-probe-claimed-${host}`).status === 0) {
  group(`${host} is measured already: this job only waits for the other hosts of ${hostGroup}`, true);
  const deadline = Date.now() + Number(process.env.DISK_PROBE_HOLD_MINUTES || "10") * 60_000;
  const prefix = `disk-probe-done-${hostGroup}-`;
  for (;;) {
    const keys = (metaData("keys").stdout ?? "").split("\n").filter(key => key.startsWith(prefix));
    console.log(
      `${new Date().toISOString()} measured: ${keys.map(key => key.slice(prefix.length)).join(", ") || "none"}`,
    );
    if (keys.length >= expectedHosts || Date.now() > deadline) break;
    spawnSync("/bin/sleep", ["20"]);
  }
  process.exit(0);
}
metaData("set", `disk-probe-claimed-${host}`, process.env.BUILDKITE_JOB_ID ?? "local");

// ---------------------------------------------------------------------------------------------------------------

sh(
  "Machine",
  `date -u; date; hostname; scutil --get ComputerName; scutil --get LocalHostName; sw_vers; uname -a
   sysctl -n hw.model hw.memsize hw.ncpu kern.boottime; uptime; id
   echo "HOME=$HOME"; echo "TMPDIR=$TMPDIR"; getconf DARWIN_USER_TEMP_DIR; getconf DARWIN_USER_CACHE_DIR
   which -a git node bun buildkite-agent brew tart 2>&1; git --version; node --version; buildkite-agent --version`,
);
sh("df", "df -k; echo; df -h");
sh("diskutil apfs list", "diskutil apfs list");
sh("diskutil info /System/Volumes/Data", "diskutil info /System/Volumes/Data");
sh(
  "Snapshots",
  `for volume in / /System/Volumes/Data; do
     echo "== tmutil listlocalsnapshots $volume"; tmutil listlocalsnapshots "$volume" 2>&1
     echo "== diskutil apfs listSnapshots $volume"; diskutil apfs listSnapshots "$volume" 2>&1
   done
   echo "== tmutil listlocalsnapshotdates"; tmutil listlocalsnapshotdates 2>&1`,
);
sh(
  "Time Machine, software update, swap",
  `echo "== com.apple.TimeMachine"; defaults read /Library/Preferences/com.apple.TimeMachine 2>&1 | head -40
   echo "== com.apple.SoftwareUpdate"; defaults read /Library/Preferences/com.apple.SoftwareUpdate 2>&1 | head -60
   echo "== softwareupdate --history"; softwareupdate --history 2>&1 | tail -12
   echo "== swap"; sysctl vm.swapusage; ls -la /System/Volumes/VM /private/var/vm 2>&1`,
);
sh(
  "launchd: the cleanup and the agent",
  `ls -la /Library/LaunchDaemons /Library/LaunchAgents "$HOME/Library/LaunchAgents" 2>&1
   for plist in /Library/LaunchDaemons/com.buildkite.cleanup.plist /Library/LaunchDaemons/buildkite-agent.plist; do
     echo "== $plist"; cat "$plist" 2>&1
   done
   echo "== other jobs that name a cleanup"
   grep -l -i -E "clean|prune|purge" /Library/LaunchDaemons/*.plist /Library/LaunchAgents/*.plist "$HOME"/Library/LaunchAgents/*.plist 2>/dev/null
   echo "== launchctl print system/com.buildkite.cleanup"; launchctl print system/com.buildkite.cleanup 2>&1 | head -70
   echo "== crontab lines: $(crontab -l 2>/dev/null | grep -v '^#' | grep -c .)"`,
);
sh(
  "The agent's folders",
  `for folder in "$HOME/Library/Services/buildkite-agent" "$HOME/Library/Services/buildkite-agent/builds" \
     "$HOME"/Library/Services/buildkite-agent/builds/* "$HOME/Library/Caches/buildkite-agent" \
     "$HOME/Library/Caches/buildkite-agent/git" "$HOME/.buildkite-agent" \
     /opt/homebrew/var/buildkite-agent /opt/homebrew/etc/buildkite-agent /usr/local/var/buildkite-agent /usr/local/etc/buildkite-agent; do
     echo "== $folder"; ls -la "$folder" 2>&1 | head -60
   done
   echo "== $HOME/Library/Logs/buildkite-agent: $(ls "$HOME/Library/Logs/buildkite-agent" 2>/dev/null | wc -l) entries, $(du -sk "$HOME/Library/Logs/buildkite-agent" 2>/dev/null | cut -f1) KiB"
   ls -laT "$HOME/Library/Logs/buildkite-agent" 2>&1 | sort -k5,5nr | head -25`,
);
sh(
  "The git mirror of the agent",
  `echo "== global and system configuration"; git config --global --list 2>&1; git config --system --list 2>&1
   for mirror in "$HOME"/Library/Caches/buildkite-agent/git/*/; do
     echo "== $mirror"
     git --git-dir "$mirror" count-objects -v 2>&1
     echo "references: $(git --git-dir "$mirror" for-each-ref | wc -l)"
     git --git-dir "$mirror" for-each-ref --format='%(refname)' | cut -d/ -f1-2 | sort | uniq -c
     echo "-- configuration"; git --git-dir "$mirror" config --local --list 2>&1
     echo "-- top level"; ls -laT "$mirror" 2>&1
     echo "-- gc.log"; cat "$mirror/gc.log" 2>&1
     echo "-- objects/pack: $(ls "$mirror/objects/pack" 2>/dev/null | wc -l) entries; folders of loose objects: $(ls "$mirror/objects" 2>/dev/null | grep -c -E '^[0-9a-f]{2}$')"
     echo "-- temporary files in objects"; find "$mirror/objects" -maxdepth 2 -name 'tmp_*' -exec ls -laT {} + 2>&1 | head -40
     echo "-- packs by size (bytes, date, name)"; ls -laT "$mirror/objects/pack" 2>&1 | grep -E '\\.pack$' | awk '{print $5, $6, $7, $8, $9, $10}' | sort -nr | head -60
     echo "-- bytes of *.pack by the day of their creation"
     stat -f '%SB %z' -t '%Y-%m-%d' "$mirror"/objects/pack/*.pack 2>/dev/null | awk '{bytes[$1] += $2; count[$1] += 1} END {for (d in bytes) printf "%s %6d MiB %5d packs\\n", d, bytes[d] / 1048576, count[d]}' | sort
   done
   echo "== the checkout of this job"
   du -sk .git 2>&1; git count-objects -v 2>&1; cat .git/objects/info/alternates 2>&1`,
  { timeout: 300_000, most: 700 },
);
sh(
  "Crash and diagnostic reports",
  `for folder in "$HOME/Library/Logs/DiagnosticReports" /Library/Logs/DiagnosticReports "$HOME/Library/Logs" /Library/Logs /private/var/log; do
     echo "== $folder: $(ls "$folder" 2>/dev/null | wc -l) entries, $(du -sk "$folder" 2>/dev/null | cut -f1) KiB"
     ls -laT "$folder" 2>&1 | sort -k5,5nr | head -12
     echo "-- by name"; ls "$folder" 2>/dev/null | sed -E 's/[-_.][0-9].*//' | sort | uniq -c | sort -rn | head -15
   done`,
);
sh(
  "/private/var/db, /private/var/folders, Rosetta",
  `ls -la /private/var/db 2>&1 | head -220
   for folder in /private/var/db/SystemPolicyConfiguration /private/var/db/oah /private/var/db/diagnostics /private/var/db/uuidtext /private/var/protected /cores /private/var/folders /private/var/folders/*; do
     echo "== $folder"; ls -la "$folder" 2>&1 | head -40
   done
   echo "== Rosetta"; ls -la /Library/Apple/usr/share/rosetta 2>&1; pgrep -l oahd 2>&1`,
);
sh(
  "Listings",
  `for folder in "$HOME" "$HOME/Library/Caches" /private/tmp "$(getconf DARWIN_USER_TEMP_DIR)" "$(getconf DARWIN_USER_CACHE_DIR)" \
     "$HOME/.bun" "$HOME/.bun/install/cache" "$HOME/.cache" /Library/Caches /opt /usr/local /Users /Users/Shared /private/var/tmp; do
     echo "== $folder: $(ls -A "$folder" 2>/dev/null | wc -l) entries"; ls -laT "$folder" 2>&1 | head -70
   done
   echo "== Spotlight"; mdutil -s / /System/Volumes/Data 2>&1`,
  { most: 1200 },
);
sh(
  "The bytecode cache of the system's Python",
  `which -a python3 python 2>&1
   python3 -c 'import sys; print(sys.executable, sys.version.split()[0], "pycache_prefix =", sys.pycache_prefix, "dont_write_bytecode =", sys.dont_write_bytecode)' 2>&1
   PYTHONDONTWRITEBYTECODE=1 python3 -c 'import sys; print("with PYTHONDONTWRITEBYTECODE=1: dont_write_bytecode =", sys.dont_write_bytecode)' 2>&1
   cache="$HOME/Library/Caches/com.apple.python"
   echo "== $cache"; ls -laT "$cache" 2>&1 | head -20; ls -laT "$cache/private" 2>&1 | head; echo "folders in private/tmp: $(ls "$cache/private/tmp" 2>/dev/null | wc -l)"
   echo "== the oldest and the newest folders in private/tmp"; ls -ltrT "$cache/private/tmp" 2>/dev/null | sed -n '2,4p'; ls -ltT "$cache/private/tmp" 2>/dev/null | sed -n '2,4p'
   echo "== folders in private/tmp/* by name, without the random ending"
   find "$cache/private/tmp" -mindepth 2 -maxdepth 2 2>/dev/null | sed -E 's|.*/||; s/_[A-Za-z0-9]{6}$//' | sort | uniq -c | sort -rn | head -50`,
  { timeout: 180_000 },
);
sh(
  "The bytecode cache: the folders of the last day, by the time of their creation (UTC)",
  `cache="$HOME/Library/Caches/com.apple.python/private/tmp"
   date -u '+now %Y-%m-%d %H:%M:%S'
   echo "folders: $(ls "$cache" 2>/dev/null | wc -l)"
   echo "created in the last 26 hours, with the folders one level down:"
   find "$cache" -mindepth 1 -maxdepth 1 -type d -Btime -26h 2>/dev/null | while read -r folder; do
     echo "$(TZ=UTC stat -f '%SB' -t '%Y-%m-%d %H:%M:%S' "$folder") $(basename "$folder"): $(ls "$folder" | sed -E 's/_[A-Za-z0-9]{6}$//; s/^bun\\.test\\..*/bun.test.*/' | sort | uniq -c | tr -s ' ' | tr '\\n' ',')"
   done | sort | tail -150`,
  { timeout: 180_000, most: 400 },
);
sh(
  "What test/internal/runner-environment.test.ts of #49831 asks, on this machine's python3, three ways",
  `folder=$(mktemp -d /tmp/disk-probe-python-XXXXXX)
   printf 'value = 1\\n' > "$folder/imported_by_the_test.py"
   script='import importlib.util, json, os, sys
sys.path.insert(0, sys.argv[1])
import imported_by_the_test
bytecode = importlib.util.cache_from_source(imported_by_the_test.__file__)
print(json.dumps({"python": sys.executable, "version": sys.version.split()[0], "prefix": sys.pycache_prefix, "dontWriteBytecode": sys.dont_write_bytecode, "bytecode": bytecode, "written": os.path.exists(bytecode)}))'
   which -a python3
   echo "== told nothing, with a cache folder of its own (the test expects: written true)"
   env -u PYTHONDONTWRITEBYTECODE PYTHONPYCACHEPREFIX="$folder/kept" python3 -c "$script" "$folder"
   echo "== told nothing, as a test runs on main (the test expects the opposite of this: written false)"
   env -u PYTHONDONTWRITEBYTECODE -u PYTHONPYCACHEPREFIX python3 -c "$script" "$folder"
   echo "== with PYTHONDONTWRITEBYTECODE=1, as the runner of #49831 starts a test (the test expects: written false)"
   rm -rf "$HOME/Library/Caches/com.apple.python$folder" "$HOME/Library/Caches/com.apple.python/private$folder" "$folder/__pycache__"
   env -u PYTHONPYCACHEPREFIX PYTHONDONTWRITEBYTECODE=1 python3 -c "$script" "$folder"
   echo "== what is left of it in Apple's folder (nothing is expected)"
   rm -rf "$folder"
   ls -d "$HOME/Library/Caches/com.apple.python$folder" "$HOME/Library/Caches/com.apple.python/private$folder" 2>&1
   rmdir "$HOME/Library/Caches/com.apple.python/tmp" 2>/dev/null; true`,
);
sh(
  "What an earlier run of this probe left in the bytecode cache",
  `left="$HOME/Library/Caches/com.apple.python/tmp"
   ls -ld "$left" "$left"/disk-probe-gyp-* 2>&1 | head -30
   du -sk "$left" 2>&1
   rm -rf "$left"/disk-probe-gyp-*
   rmdir "$left" 2>&1
   ls -ld "$left" 2>&1`,
);
sh(
  "What cannot be read: entries and dates of the folders themselves",
  `for folder in /System/Volumes/Data/.fseventsd /System/Volumes/Data/.Spotlight-V100 /System/Volumes/Data/.TemporaryItems /private/var/db/fseventsd \
     /private/var/dirs_cleaner /private/var/root /private/var/audit /private/var/install /private/var/ma /private/var/OOPJit \
     /System/Library/Caches/com.apple.coresymbolicationd /private/var/db/analyticsd /private/var/db/reportmemoryexception \
     /private/var/db/biome /private/var/db/CoreDuet /private/var/db/Spotlight /private/var/db/Spotlight-V100 /private/var/db/oah \
     /private/var/protected/trustd/private /private/var/protected/sfanalytics "/Library/Application Support/Apple/AssetCache/Data" \
     /private/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T /private/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/C \
     "$HOME/.Trash" "$HOME/Library/Biome" "$HOME/Library/Metadata/CoreSpotlight" "$HOME/Library/Application Support/Knowledge" \
     "$HOME/Library/IntelligencePlatform" "$HOME/Library/Daemon Containers" "$HOME/Library/Containers" "$HOME/Library/Group Containers"; do
     ls -ldTOe "$folder" 2>&1
   done
   echo "== folders that a cleanup could empty: owner and flags"
   ls -ldTOe /System/Volumes/Data/.fseventsd /private/var/db/uuidtext /private/var/db/uuidtext/4C /private/var/db/diagnostics /Library/Logs/DiagnosticReports "$HOME/Library/Caches/com.apple.python" 2>&1
   echo "== files with known names inside them"
   for file in /System/Volumes/Data/.fseventsd/fseventsd-uuid /System/Volumes/Data/.Spotlight-V100/Store-V2 /System/Volumes/Data/.Spotlight-V100/VolumeConfiguration.plist \
     /System/Library/Caches/com.apple.coresymbolicationd/data /private/var/root/Library /private/var/root/Library/Caches /private/var/root/Library/Logs; do
     ls -ldTO "$file" 2>&1
   done`,
);
sh(
  "Processes (by processor time since the start of the machine)",
  `uptime; ps -Ao user,pid,etime,time,rss,comm | awk 'NR > 1 {n = split($4, t, ":"); s = 0; for (i = 1; i <= n; i++) s = s * 60 + t[i]; printf "%9.1f s  %s\\n", s, $0}' | sort -k1,1nr | head -45`,
);
sh(
  "Diagnostic reports: kinds, and the reports about a process that wrote or computed too much",
  `cd /Library/Logs/DiagnosticReports || exit 0
   echo "== by the ending of the name"; ls | sed -E 's/^.*[0-9]{6}_[^.]*//; s/^[^.]*$/(none)/' | sort | uniq -c | sort -rn | head -20
   echo "== *.diag by process"; ls | grep -E '\\.diag$' | sed -E 's/_[0-9]{4}-.*//' | sort | uniq -c | sort -rn | head -30
   echo "== every *.diag"; ls -lT | grep -E '\\.diag$' | awk '{print $5, $6, $7, $8, $9, $10}' | tail -80
   for process in $(ls | grep -E '\\.diag$' | sed -E 's/_[0-9]{4}-.*//' | sort -u | head -12); do
     report=$(ls -t | grep -E "^\${process}_.*\\.diag$" | head -1)
     echo "== $report"; head -42 "$report" | cut -c1-220
   done
   echo "== what each report of these daemons says"
   grep -H -m1 -E '^(Writes|CPU):' fseventsd_* mds_stores_* mds_2* coresymbolicationd_* logd_* syspolicyd_* ReportCrash_* 2>/dev/null | cut -c1-260
   echo "== crash reports by day: reports, and different executables by the UUID in the first line"
   awk 'FNR == 1 { match(FILENAME, /20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]-/); day = substr(FILENAME, RSTART, 10); uuid = $0; sub(/^.*"slice_uuid":"/, "", uuid); sub(/".*$/, "", uuid); print day, uuid; nextfile }' *.ips 2>/dev/null | sort | awk '{reports[$1] += 1; if (!seen[$0]++) different[$1] += 1} END {for (d in reports) print d, reports[d], different[d]}' | sort | tail -45
   echo "== crash reports: time in the name, UUID, name of the executable: by day, then by name, then the last 3 days"
   awk 'FNR == 1 { match(FILENAME, /20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]/); stamp = substr(FILENAME, RSTART, 17); uuid = $0; sub(/^.*"slice_uuid":"/, "", uuid); sub(/".*$/, "", uuid); app = $0; sub(/^.*"app_name":"/, "", app); sub(/".*$/, "", app); print stamp, uuid, app; nextfile }' *.ips 2>/dev/null | sort > /tmp/disk-probe-reports.txt
   echo "day reports different-UUIDs of-them-seen-on-an-earlier-day"
   awk '{ day = substr($1, 1, 10); reports[day] += 1; if (!((day " " $2) in today)) { today[day " " $2] = 1; different[day] += 1; if (($2 in first) && first[$2] != day) again[day] += 1 } if (!($2 in first)) first[$2] = day } END { for (d in reports) print d, reports[d], different[d], again[d] + 0 }' /tmp/disk-probe-reports.txt | sort | tail -40
   echo "name reports different-UUIDs"
   awk '{ reports[$3] += 1; if (!(($3 " " $2) in seen)) { seen[$3 " " $2] = 1; different[$3] += 1 } } END { for (n in reports) print n, reports[n], different[n] }' /tmp/disk-probe-reports.txt | sort -k3,3nr | head -25
   echo "all: $(wc -l < /tmp/disk-probe-reports.txt) reports, $(awk '{print $2}' /tmp/disk-probe-reports.txt | sort -u | wc -l) different UUIDs"
   awk -v from="$(date -v-2d '+%Y-%m-%d')" 'substr($1, 1, 10) >= from' /tmp/disk-probe-reports.txt | tail -220
   rm -f /tmp/disk-probe-reports.txt
   echo "== crash reports by the name of the process (all)"; ls | grep -E '\\.ips$' | sed -E 's/-20[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{6}.*//' | sort | uniq -c | sort -rn | head -60
   echo "== the newest shutdown stall"; ls -t | grep -i stall | head -1 | while read -r report; do head -40 "$report" | cut -c1-220; done`,
  { most: 700 },
);
sh("Spotlight: what is indexed", `mdutil -s -a 2>&1; mdutil -L /System/Volumes/Data 2>&1 | head -20`, {
  timeout: 120_000,
});
if (process.env.DISK_PROBE_SYSTEM_LOG)
  sh(
    "The system log: the first 15 minutes after the start, and the last 30 minutes, of the daemons that keep records of files",
    `boot=$(sysctl -n kern.boottime | sed -E 's/^[^0-9]*([0-9]+).*/\\1/')
   from=$(date -r "$boot" '+%Y-%m-%d %H:%M:%S'); to=$(date -r "$((boot + 900))" '+%Y-%m-%d %H:%M:%S')
   which='process == "fseventsd" OR process == "dirs_cleaner" OR process == "dirhelper" OR process == "deleted" OR process == "coresymbolicationd" OR process == "mds" OR process == "mds_stores"'
   echo "== from $from to $to"
   log show --start "$from" --end "$to" --style compact --predicate "$which" 2>&1 | cut -c1-300 > /tmp/disk-probe-log-start.txt
   echo "lines: $(wc -l < /tmp/disk-probe-log-start.txt)"; awk '{print $4}' /tmp/disk-probe-log-start.txt | cut -d'[' -f1 | sort | uniq -c | sort -rn | head -12
   grep -E 'fseventsd|dirs_cleaner|dirhelper|deleted' /tmp/disk-probe-log-start.txt | head -150
   grep -i -E 'purg|rebuild|reindex|corrupt|low disk|free space|out of sync|destroy|journal|compact|vacuum' /tmp/disk-probe-log-start.txt | grep -v -E 'fseventsd|dirs_cleaner|dirhelper|deleted' | head -80
   echo "== the last 30 minutes"
   log show --last 30m --style compact --predicate "$which" 2>&1 | cut -c1-300 > /tmp/disk-probe-log-last.txt
   echo "lines: $(wc -l < /tmp/disk-probe-log-last.txt)"; awk '{print $4}' /tmp/disk-probe-log-last.txt | cut -d'[' -f1 | sort | uniq -c | sort -rn | head -12
   grep -E 'fseventsd|dirs_cleaner|dirhelper|deleted|coresymbolicationd' /tmp/disk-probe-log-last.txt | tail -60
   grep -i -E 'purg|rebuild|reindex|corrupt|low disk|free space|out of sync|destroy|journal|compact|vacuum' /tmp/disk-probe-log-last.txt | tail -60
   rm -f /tmp/disk-probe-log-start.txt /tmp/disk-probe-log-last.txt
   echo "== /private/var/log/system.log"; grep -i -E 'fseventsd|dirs_cleaner|no space|disk full|low disk' /private/var/log/system.log 2>&1 | tail -20
   echo "== /private/var/log/shutdown_monitor.log"; tail -25 /private/var/log/shutdown_monitor.log 2>&1 | cut -c1-220
   echo "== /private/var/log/fsck_apfs.log"; tail -30 /private/var/log/fsck_apfs.log 2>&1 | cut -c1-220`,
    { timeout: 600_000, most: 700 },
  );
sh(
  "Processes (by memory)",
  `ps -Ao user,pid,ppid,etime,rss,comm | sort -k5,5nr | head -60; echo; echo "processes: $(ps -A | wc -l)"`,
);

// ---------------------------------------------------------------------------------------------------------------
// One pass over the Data volume. For each folder: the allocated bytes, the files, and how much of it is in files
// that were created, or last changed, on each of the last DAYS days.

const root = process.env.DISK_PROBE_ROOT || "/System/Volumes/Data";
const keepMin = 4 * MiB;
const bigFileMin = 16 * MiB;
const bigFiles = [];
const denied = [];
let deniedEntries = 0;
const seenLinks = new Set();
/** Folders with many entries: what the names are like, and the bytes under each kind of name. */
const crowded = [];
const kindOf = name =>
  name
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{20,}/gi, "<uuid>")
    .replace(/[0-9a-f]{7,}/gi, "<hex>")
    .replace(/\d+/g, "<n>");
let entries = 0;
let lastSaid = Date.now();
const walkBegan = Date.now();
const walkDeadline = walkBegan + 12 * 60_000;
let cutShort = false;

const bucket = ms => {
  const ago = Math.floor((now - ms) / DAY);
  return ago < 0 ? 0 : ago > DAYS ? DAYS : ago;
};

function walk(path, name, dev) {
  const node = {
    name,
    bytes: 0,
    files: 0,
    folders: 0,
    denied: 0,
    born: new Array(DAYS + 1).fill(0),
    changed: new Array(DAYS + 1).fill(0),
    children: [],
  };
  let dir;
  try {
    dir = opendirSync(path);
  } catch (error) {
    node.denied = 1;
    if (denied.length < 3000) {
      let about = "";
      try {
        // On APFS the size of a folder is 32 bytes for each of its entries, and for two more.
        const stat = lstatSync(path);
        const entriesInIt = Math.max(0, Math.round(stat.size / 32) - 2);
        about = `${String(entriesInIt).padStart(8)} entries, changed ${day(stat.mtimeMs)}, created ${day(stat.birthtimeMs)}, uid ${stat.uid}, mode ${(stat.mode & 0o7777).toString(8)}`;
        deniedEntries += entriesInIt;
      } catch {}
      denied.push(`${error.code.padEnd(6)} ${about}  ${path.slice(root.length) || "/"}`);
    }
    return node;
  }
  const direct = [];
  try {
    for (;;) {
      let entry;
      try {
        entry = dir.readSync();
      } catch (error) {
        node.denied += 1;
        if (denied.length < 3000) denied.push(`${error.code} (while it was read) ${path.slice(root.length) || "/"}`);
        break;
      }
      if (!entry) break;
      const child = `${path}/${entry.name}`;
      let stat;
      try {
        stat = lstatSync(child);
      } catch {
        continue;
      }
      entries += 1;
      if (entries % 4096 === 0) {
        const at = Date.now();
        if (at > walkDeadline) cutShort = true;
        if (at - lastSaid > 30_000) {
          lastSaid = at;
          console.log(
            `  ... ${entries} entries after ${Math.round((at - walkBegan) / 1000)} s, at ${child.slice(root.length)}`,
          );
        }
      }
      if (stat.isDirectory()) {
        // Not another volume, and not a folder that the automounter fills.
        if (stat.dev !== dev || cutShort) continue;
        const sub = walk(child, entry.name, dev);
        node.bytes += sub.bytes;
        node.files += sub.files;
        node.folders += sub.folders + 1;
        node.denied += sub.denied;
        for (let i = 0; i <= DAYS; i++) {
          node.born[i] += sub.born[i];
          node.changed[i] += sub.changed[i];
        }
        if (sub.bytes >= keepMin || sub.files >= 20_000 || sub.denied) node.children.push(sub);
        direct.push(entry.name, sub.bytes);
        continue;
      }
      if (stat.nlink > 1) {
        if (seenLinks.has(stat.ino)) continue;
        seenLinks.add(stat.ino);
      }
      const bytes = stat.blocks * 512;
      direct.push(entry.name, bytes);
      node.bytes += bytes;
      node.files += 1;
      node.born[bucket(stat.birthtimeMs)] += bytes;
      node.changed[bucket(stat.ctimeMs)] += bytes;
      if (bytes >= bigFileMin) {
        bigFiles.push({
          path: child.slice(root.length),
          bytes,
          born: stat.birthtimeMs,
          modified: stat.mtimeMs,
          changed: stat.ctimeMs,
          links: stat.nlink,
        });
      }
    }
  } finally {
    try {
      dir.closeSync();
    } catch {}
  }
  if (direct.length >= 2 * 300) {
    const kinds = new Map();
    for (let i = 0; i < direct.length; i += 2) {
      const kind = kindOf(direct[i]);
      const known = kinds.get(kind);
      if (known) {
        known.count += 1;
        known.bytes += direct[i + 1];
      } else kinds.set(kind, { kind, count: 1, bytes: direct[i + 1], example: direct[i] });
    }
    crowded.push({
      path: path.slice(root.length) || "/",
      entries: direct.length / 2,
      bytes: node.bytes,
      kinds: [...kinds.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 12),
    });
  }
  return node;
}

// ---------------------------------------------------------------------------------------------------------------
// What a number of file events costs. The probe creates empty files with random names in its own folder of the
// per-user temporary folder and removes them, 20000 at a time. No file is left, so what the volume has lost after
// it is what the system wrote about the events. The FSEvents log is a folder that only root can list, but the size
// of the folder itself says how many files it has.

const fseventsLog = "/System/Volumes/Data/.fseventsd";
const logFiles = () => {
  try {
    return Math.round(lstatSync(fseventsLog).size / 32) - 2;
  } catch {
    return NaN;
  }
};
const usedKiB = () => {
  const { stdout } = spawnSync("/bin/df", ["-k", "/System/Volumes/Data"], { encoding: "utf8" });
  return Number(/^\S+\s+\d+\s+(\d+)/m.exec((stdout ?? "").split("\n")[1] ?? "")?.[1] ?? NaN);
};
const pause = seconds => spawnSync("/bin/sleep", [String(seconds)]);
const reading = label => {
  spawnSync("/bin/sync");
  const at = { label, time: Date.now(), files: logFiles(), used: usedKiB() };
  console.log(
    `${new Date(at.time).toISOString()}  ${label.padEnd(34)} FSEvents log files: ${at.files}   used: ${at.used} KiB`,
  );
  return at;
};
const between = (a, b) =>
  `${b.files - a.files} new FSEvents log files, ${((b.used - a.used) / 1024).toFixed(1)} MiB more used, in ${((b.time - a.time) / 1000).toFixed(0)} s`;

if (Number(process.env.DISK_PROBE_EVENTS || "0") > 0) {
  group("What file events cost: empty files with random names, created and removed", true);
  try {
    const folder = mkdtempSync(
      join(
        spawnSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).stdout.trim() || "/tmp",
        "disk-probe-events-",
      ),
    );
    console.log(`folder: ${folder}`);
    const first = reading("start");
    pause(30);
    const idle = reading("after 30 s in which nothing runs");
    console.log(`  idle: ${between(first, idle)}`);
    const most = Number(process.env.DISK_PROBE_EVENTS || "0");
    const began = Date.now();
    let made = 0;
    while (made < most && Date.now() - began < 150_000 && !(usedKiB() - idle.used >= 300 * 1024)) {
      const inner = join(folder, randomBytes(8).toString("hex"), randomBytes(8).toString("hex"));
      mkdirSync(inner, { recursive: true });
      const names = [];
      for (let i = 0; i < 20_000; i++) {
        const name = join(inner, `${randomBytes(16).toString("hex")}.js`);
        closeSync(openSync(name, "w"));
        names.push(name);
      }
      for (const name of names) unlinkSync(name);
      rmSync(join(inner, ".."), { recursive: true, force: true });
      made += names.length;
    }
    rmSync(folder, { recursive: true, force: true });
    const done = reading(`after ${made} files`);
    pause(15);
    const settled = reading("15 s later");
    pause(30);
    const later = reading("30 s later");
    console.log(`  the files: ${between(idle, settled)}`);
    console.log(`  the 30 s after them: ${between(settled, later)}`);
    const files = later.files - idle.files;
    if (files > 0) {
      console.log(
        `  for each new FSEvents log file: ${((later.used - idle.used) / files).toFixed(0)} KiB, and ${Math.round(made / files)} of the files that the probe made`,
      );
    }
    void done;
  } catch (error) {
    console.log(`the experiment failed: ${error?.stack ?? error}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// What the crash of an executable costs. Only on a machine with room: what the system keeps about a crash stays.
// The executable is the profile build of a build of main that no bare agent has tested, so the machine has not
// seen it. It is started under new names, as a copy, with another UUID, and as the base of a compiled program.

const availableKiB = () => {
  const { stdout } = spawnSync("/bin/df", ["-k", "/System/Volumes/Data"], { encoding: "utf8" });
  return Number(/^\S+\s+\d+\s+\d+\s+(\d+)/m.exec((stdout ?? "").split("\n")[1] ?? "")?.[1] ?? NaN);
};
const crashBuild = process.env.DISK_PROBE_CRASH_BUILD;
if (crashBuild && availableKiB() >= 200 * 1024 * 1024) {
  group("What a crash costs: a profile build that this machine has not seen", true);
  const work = mkdtempSync("/tmp/disk-probe-crash-");
  try {
    const reports = "/Library/Logs/DiagnosticReports";
    const daemons = () =>
      spawnSync(
        "/bin/sh",
        ["-c", "ps -Ao time,rss,comm | grep -E 'coresymbolicationd|ReportCrash|mds_stores|fseventsd' | grep -v grep"],
        { encoding: "utf8" },
      )
        .stdout.trim()
        .replace(/\n/g, " | ");
    const cacheFolder = () =>
      spawnSync("/bin/ls", ["-ldT", "/System/Library/Caches/com.apple.coresymbolicationd"], {
        encoding: "utf8",
      }).stdout.trim();
    console.log(`processor time, memory: ${daemons()}`);
    console.log(cacheFolder());
    const downloaded = spawnSync(
      "buildkite-agent",
      [
        "artifact",
        "download",
        "bun-darwin-aarch64-profile.zip",
        `${work}/`,
        "--build",
        crashBuild,
        "--step",
        "darwin-aarch64-build-bun",
      ],
      { stdio: "inherit", timeout: 600_000 },
    );
    console.log(`download: exit ${downloaded.status ?? downloaded.signal}`);
    const unzipped = spawnSync(
      "/usr/bin/unzip",
      ["-q", "-o", join(work, "bun-darwin-aarch64-profile.zip"), "-d", work],
      { stdio: "inherit", timeout: 300_000 },
    );
    console.log(`unzip: exit ${unzipped.status ?? unzipped.signal}`);
    rmSync(join(work, "bun-darwin-aarch64-profile.zip"), { force: true });
    const original = join(work, "bun-darwin-aarch64-profile", "bun-profile");
    console.log(
      spawnSync(
        "/bin/sh",
        ["-c", `ls -la "${original}"; dwarfdump --uuid "${original}" 2>&1; nm "${original}" 2>/dev/null | wc -l`],
        { encoding: "utf8" },
      ).stdout.trim(),
    );

    /** Gives the copy another LC_UUID, and signs it again. */
    const withAnotherUuid = file => {
      const fd = openSync(file, "r+");
      try {
        const header = Buffer.alloc(32);
        readSync(fd, header, 0, 32, 0);
        if (header.readUInt32LE(0) !== 0xfeedfacf)
          throw new Error(`not a 64-bit Mach-O file: ${header.readUInt32LE(0).toString(16)}`);
        const commands = Buffer.alloc(header.readUInt32LE(20));
        readSync(fd, commands, 0, commands.length, 32);
        for (let at = 0, i = 0; i < header.readUInt32LE(16); i++) {
          if (commands.readUInt32LE(at) === 0x1b) {
            const uuid = randomBytes(16);
            writeSync(fd, uuid, 0, 16, 32 + at + 8);
            return uuid.toString("hex");
          }
          at += commands.readUInt32LE(at + 4);
        }
        return "no LC_UUID";
      } finally {
        closeSync(fd);
      }
    };
    const sign = file => {
      const signed = spawnSync(
        "/usr/bin/codesign",
        ["--force", "--sign", "-", "--preserve-metadata=entitlements", file],
        {
          encoding: "utf8",
          timeout: 300_000,
        },
      );
      return `codesign: exit ${signed.status ?? signed.signal} ${(signed.stderr ?? "").trim().slice(0, 200)}`;
    };
    const clone = (from, to) => {
      mkdirSync(join(to, ".."), { recursive: true });
      const cloned = spawnSync("/bin/cp", ["-c", from, to], { encoding: "utf8" });
      if (cloned.status !== 0) throw new Error(`cp -c: ${cloned.stderr}`);
      return to;
    };
    const environment = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: work,
      BUN_DEBUG_QUIET_LOGS: "1",
      BUN_ENABLE_CRASH_REPORTING: "0",
      NO_COLOR: "1",
    };
    const crash = (label, file, args) => {
      const had = new Set(readdirSync(reports));
      const before = reading(`before: ${label}`);
      const ran = spawnSync(file, args, {
        encoding: "utf8",
        timeout: 120_000,
        stdio: ["ignore", "pipe", "pipe"],
        env: environment,
        cwd: work,
      });
      if (ran.error) {
        console.log(`  => ${ran.error}`);
        return;
      }
      let report;
      const deadline = Date.now() + 150_000;
      while (!report && Date.now() < deadline) {
        report = readdirSync(reports).find(name => !had.has(name) && name.startsWith(file.split("/").pop()));
        if (!report) pause(1);
      }
      const seen = Date.now();
      pause(10);
      const after = reading(`after: ${label}`);
      console.log(
        `  => exit ${ran.status ?? ran.signal}; ${report ? `${report} (${lstatSync(join(reports, report)).size} bytes) ${((seen - before.time) / 1000).toFixed(0)} s after the start` : "no report in 150 s"}; ` +
          `${between(before, after)}; ${(ran.stderr ?? "").trim().split("\n")[0]?.slice(0, 120) ?? ""}`,
      );
      return after;
    };
    const abort = ["-e", "process.abort()"];

    const one = join(work, "disk-probe-one");
    spawnSync("/bin/mv", [original, one]);
    crash("1: a new executable, first crash", one, abort);
    crash("2: the same file, second crash", one, abort);
    crash("3: the same file, third crash", one, abort);
    const two = clone(one, join(work, "copy", "disk-probe-two"));
    crash("4: a copy in another folder, same UUID", two, abort);
    const three = clone(one, join(work, "disk-probe-three"));
    console.log(`  UUID of the next: ${withAnotherUuid(three)}; ${sign(three)}`);
    crash("5: a copy with another UUID, first crash", three, abort);
    crash("6: the same, second crash", three, abort);
    const four = clone(one, join(work, "disk-probe-four"));
    console.log(`  UUID of the next: ${withAnotherUuid(four)}; ${sign(four)}`);
    crash("7: a copy with a third UUID", four, abort);
    writeFileSync(join(work, "five.js"), "process.abort();\n");
    const built = spawnSync(one, ["build", "--compile", "./five.js", "--outfile", "disk-probe-five"], {
      encoding: "utf8",
      timeout: 300_000,
      env: environment,
      cwd: work,
    });
    console.log(
      `  bun build --compile: exit ${built.status ?? built.signal} ${(built.stderr ?? "").trim().split("\n").slice(-1)[0]?.slice(0, 160) ?? ""}`,
    );
    console.log(
      `  ${spawnSync(
        "/bin/sh",
        ["-c", `ls -la "${work}/disk-probe-five"; dwarfdump --uuid "${work}/disk-probe-five" 2>&1`],
        { encoding: "utf8" },
      )
        .stdout.trim()
        .replace(/\n/g, " | ")}`,
    );
    crash("8: a program of bun build --compile", join(work, "disk-probe-five"), []);
    writeFileSync(
      join(work, "six.js"),
      `console.log(${JSON.stringify(randomBytes(64).toString("hex"))}); process.abort();\n`,
    );
    spawnSync(one, ["build", "--compile", "./six.js", "--outfile", "disk-probe-six"], {
      encoding: "utf8",
      timeout: 300_000,
      env: environment,
      cwd: work,
    });
    crash("9: another program of bun build --compile", join(work, "disk-probe-six"), []);
    console.log(`processor time, memory: ${daemons()}`);
    console.log(cacheFolder());
  } catch (error) {
    console.log(`the experiment failed: ${error?.stack ?? error}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
    reading("after the folder of the experiment is removed");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// What the bytecode cache of Python is worth to node-gyp. A test has its own copy of node-gyp in a new folder, so
// each round copies gyp to a new folder and imports it twice, in three ways: as today, with the cache in the
// folder itself, and with no cache written.

const gypOfNpm = "/usr/local/lib/node_modules/npm/node_modules/node-gyp/gyp";
if (process.env.DISK_PROBE_PYTHON) {
  group("What the bytecode cache is worth: gyp imported from a new folder, twice", true);
  try {
    const imports =
      "import sys; sys.path.insert(0, sys.argv[1]); import gyp, gyp.input, gyp.generator.make, gyp.generator.ninja, gyp.xcode_emulation, gyp.MSVSVersion";
    const cacheOfApple = join(home, "Library/Caches/com.apple.python");
    const ways = {
      "as today": () => ({}),
      "PYTHONPYCACHEPREFIX in the folder": folder => ({ PYTHONPYCACHEPREFIX: join(folder, "pycache") }),
      "PYTHONDONTWRITEBYTECODE=1": () => ({ PYTHONDONTWRITEBYTECODE: "1" }),
    };
    const times = Object.fromEntries(
      Object.keys(ways).map(way => [way, { first: [], second: [], files: [], bytes: [] }]),
    );
    for (let round = 0; round < 6; round++) {
      for (const [way, environment] of Object.entries(ways)) {
        const folder = mkdtempSync("/tmp/disk-probe-gyp-");
        spawnSync("/bin/cp", ["-R", join(gypOfNpm, "pylib"), join(folder, "pylib")]);
        const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...environment(folder) };
        const once = () => {
          const began = performance.now();
          const ran = spawnSync("python3", ["-c", imports, join(folder, "pylib")], { env, encoding: "utf8" });
          if (ran.status !== 0) throw new Error(`python3: ${ran.status} ${ran.stderr}`);
          return performance.now() - began;
        };
        times[way].first.push(once());
        times[way].second.push(once());
        // What this round wrote as bytecode, wherever it is.
        const written = spawnSync(
          "/bin/sh",
          [
            "-c",
            `find "${folder}" "${cacheOfApple}/private/tmp/${folder.split("/").pop()}" -name '*.pyc' 2>/dev/null | wc -l; du -sk "${join(folder, "pycache")}" "${cacheOfApple}/private/tmp/${folder.split("/").pop()}" 2>/dev/null | awk '{s += $1} END {print s + 0}'`,
          ],
          { encoding: "utf8" },
        )
          .stdout.trim()
          .split("\n");
        times[way].files.push(Number(written[0]));
        times[way].bytes.push(Number(written[1]));
        rmSync(folder, { recursive: true, force: true });
        rmSync(join(cacheOfApple, "private/tmp", folder.split("/").pop()), { recursive: true, force: true });
      }
    }
    const middle = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
    for (const [way, { first, second, files, bytes }] of Object.entries(times)) {
      console.log(
        `${way.padEnd(36)} first import ${middle(first).toFixed(0)} ms (${first.map(ms => ms.toFixed(0)).join(" ")}), second ${middle(second).toFixed(0)} ms (${second.map(ms => ms.toFixed(0)).join(" ")}); ` +
          `bytecode files written ${middle(files)}, ${middle(bytes)} KiB`,
      );
    }
  } catch (error) {
    console.log(`the measurement failed: ${error?.stack ?? error}`);
  }
}

group("The walk of the Data volume", true);
let tree;
try {
  const dev = lstatSync(root).dev;
  tree = walk(root, "", dev);
} catch (error) {
  console.log(`the walk failed: ${error?.stack ?? error}`);
}
console.log(
  `${entries} entries in ${Math.round((Date.now() - walkBegan) / 1000)} s${cutShort ? " (CUT SHORT at the time limit)" : ""}; ` +
    `${denied.length} folders that could not be read`,
);

const within = (array, days) => array.slice(0, days).reduce((sum, value) => sum + value, 0);

if (tree) {
  const printMin = 96 * MiB;
  group(
    `Folders of ${size(printMin)} or more. Columns: allocated, files, bytes in files created in the last 1 / 7 / 30 days, bytes in files changed in the last 1 day, folders that could not be read`,
    true,
  );
  const print = (node, path, depth) => {
    // A folder that is little more than one folder inside it is shown as that folder.
    const only = node.children.find(child => child.bytes >= node.bytes * 0.97 && child.bytes >= printMin);
    if (only && depth > 0) return print(only, `${path}/${only.name}`, depth);
    const line =
      `${size(node.bytes).padStart(11)} ${String(node.files).padStart(8)} ` +
      `${size(within(node.born, 1)).padStart(10)} ${size(within(node.born, 7)).padStart(10)} ${size(within(node.born, 30)).padStart(10)} ` +
      `${size(within(node.changed, 1)).padStart(10)} ${String(node.denied || "").padStart(5)}  ${"  ".repeat(Math.min(depth, 12))}${path || "/"}`;
    console.log(line);
    const children = node.children.filter(child => child.bytes >= printMin).sort((a, b) => b.bytes - a.bytes);
    for (const child of children) print(child, `${path}/${child.name}`, depth + 1);
  };
  print(tree, "", 0);

  group("Bytes in files by the day of their creation, for the volume and its largest folders (MiB; today first)", true);
  const rows = [];
  const collect = (node, path, depth) => {
    if (depth <= 1 || within(node.born, 30) >= 512 * MiB) rows.push([path || "/", node]);
    for (const child of node.children) collect(child, `${path}/${child.name}`, depth + 1);
  };
  collect(tree, "", 0);
  for (const [path, node] of rows.slice(0, 90)) {
    console.log(`${path}  (${size(node.bytes)}, older than ${DAYS} days: ${size(node.born[DAYS])})`);
    console.log(
      `   created: ${node.born
        .slice(0, DAYS)
        .map(value => Math.round(value / MiB))
        .join(" ")}`,
    );
    console.log(
      `   changed: ${node.changed
        .slice(0, DAYS)
        .map(value => Math.round(value / MiB))
        .join(" ")}`,
    );
  }

  group("Folders with the most files (20000 or more)", true);
  const many = [];
  const collectMany = (node, path) => {
    if (node.files >= 20_000) many.push([path || "/", node]);
    for (const child of node.children) collectMany(child, `${path}/${child.name}`);
  };
  collectMany(tree, "");
  for (const [path, node] of many.sort((a, b) => a[0].localeCompare(b[0])).slice(0, 400)) {
    console.log(`${String(node.files).padStart(9)} files ${size(node.bytes).padStart(11)}  ${path}`);
  }
}

group("Folders with 300 or more entries, and the kinds of names in them (largest folders first)", true);
crowded.sort((a, b) => b.bytes - a.bytes);
for (const folder of crowded.slice(0, 60)) {
  console.log(`${size(folder.bytes).padStart(11)} ${String(folder.entries).padStart(8)} entries  ${folder.path}`);
  for (const kind of folder.kinds.slice(0, 6)) {
    console.log(
      `      ${size(kind.bytes).padStart(11)} ${String(kind.count).padStart(8)} x ${kind.kind}   (for example ${kind.example})`,
    );
  }
}

group("The largest files (allocated, created, modified, links, path)", true);
bigFiles.sort((a, b) => b.bytes - a.bytes);
for (const file of bigFiles.slice(0, 120)) {
  console.log(
    `${size(file.bytes).padStart(11)}  ${day(file.born)}  ${day(file.modified)}  ${String(file.links).padStart(3)}  ${file.path}`,
  );
}
group(`Files of ${size(bigFileMin)} or more that were created in the last 3 days: newest first`, true);
const recent = bigFiles.filter(file => now - file.born < 3 * DAY).sort((a, b) => b.born - a.born);
console.log(`${recent.length} files, ${size(recent.reduce((sum, file) => sum + file.bytes, 0))}`);
for (const file of recent.slice(0, 150)) {
  console.log(
    `${size(file.bytes).padStart(11)}  ${day(file.born)}  ${day(file.modified)}  ${String(file.links).padStart(3)}  ${file.path}`,
  );
}

group("Folders that could not be read: those with the most entries first", true);
const entriesOf = line => Number(/^\S+\s+(\d+) entries/.exec(line)?.[1] ?? 0);
denied.sort((a, b) => entriesOf(b) - entriesOf(a));
console.log(`${denied.length} folders with ${deniedEntries} entries directly in them`);
console.log(denied.slice(0, 45).join("\n"));
group("Folders that could not be read: the rest");
console.log(denied.slice(45, 700).join("\n"));

sh("df, after the walk", "df -k /System/Volumes/Data");

// ---------------------------------------------------------------------------------------------------------------

const artifact = `/tmp/disk-probe-${host}.json.gz`;
try {
  const json = JSON.stringify({
    host,
    when: new Date(now).toISOString(),
    days: DAYS,
    entries,
    cutShort,
    tree,
    bigFiles,
    denied,
    crowded: crowded.slice(0, 2000),
    sections,
  });
  const packed = gzipSync(json);
  writeFileSync(artifact, packed);
  console.log(`--- ${artifact}: ${json.length} bytes of JSON, as base64 of gzip between the marks`);
  console.log(`BEGIN-DISK-PROBE-JSON ${host}`);
  console.log(packed.toString("base64").replace(/(.{200})/g, "$1\n"));
  console.log(`END-DISK-PROBE-JSON ${host}`);
  if (isBuildkite) {
    const uploaded = spawnSync("buildkite-agent", ["artifact", "upload", artifact.slice(5)], {
      cwd: "/tmp",
      stdio: "inherit",
      timeout: 300_000,
    });
    console.log(`buildkite-agent artifact upload: exit ${uploaded.status ?? uploaded.signal}`);
    spawnSync("/bin/rm", ["-f", artifact]);
  }
} catch (error) {
  console.log(`the artifact failed: ${error?.stack ?? error}`);
}

metaData("set", `disk-probe-done-${hostGroup}-${host}`, new Date().toISOString());
