#!/usr/bin/env node
// TEMPORARY, not for merge. Two programs about the symbol cache of coresymbolicationd.
//
//   host   On a bare macOS agent, as the user of the agent, with no sudo. It only reads: what Apple's `symbolscache`
//          says about the cache, how much of the volume macOS counts as purgeable, and what the system log has
//          about a time in which the volume got space back.
//   guest  In the macOS guest of a tart agent. The guest is a copy that the job's end removes, and its user has sudo.
//          It crashes executables that the guest has not seen and runs, as root, the removal that #49830 puts in
//          the nightly of a bare agent.
//
// It runs under Node.js and imports nothing but Node.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
const MiB = 2 ** 20;
const isBuildkite = process.env.BUILDKITE === "true";
const cache = "/System/Volumes/Data/System/Library/Caches/com.apple.coresymbolicationd";

function group(title, expanded = false) {
  console.log(`${expanded ? "+++" : "---"} ${title}`);
}

/** Runs a shell script and prints what it prints. */
function sh(title, script, { timeout = 90_000, most = 400 } = {}) {
  if (title) group(title);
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
  console.log(
    (lines.length > most ? [...lines.slice(0, most), `... ${lines.length - most} more lines`] : lines).join("\n"),
  );
  console.log(`(${Date.now() - began} ms)`);
  return stdout ?? "";
}

/** Runs a program with arguments, no shell, and prints what it prints. */
function run(title, command, args, { timeout = 120_000 } = {}) {
  if (title) group(title);
  const began = Date.now();
  const { stdout, stderr, status, signal, error } = spawnSync(command, args, {
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * MiB,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let text = `${stdout ?? ""}${stderr ? `\n[stderr]\n${stderr}` : ""}`.trimEnd();
  if (error || signal) text += `\n[${error?.message ?? signal}]`;
  if (status) text += `\n[exit ${status}]`;
  console.log(text.split("\n").slice(0, 200).join("\n"));
  console.log(`(${Date.now() - began} ms)`);
  return stdout ?? "";
}

function metaData(...args) {
  if (!isBuildkite) return { status: 1, stdout: "" };
  return spawnSync("buildkite-agent", ["meta-data", ...args], { encoding: "utf8", timeout: 60_000 });
}

const dfLine = () => {
  const { stdout } = spawnSync("/bin/df", ["-k", "/System/Volumes/Data"], { encoding: "utf8" });
  return /^\S+\s+(\d+)\s+(\d+)\s+(\d+)/m.exec((stdout ?? "").split("\n")[1] ?? "");
};
const usedKiB = () => Number(dfLine()?.[2] ?? NaN);
const availableKiB = () => Number(dfLine()?.[3] ?? NaN);
const pause = seconds => spawnSync("/bin/sleep", [String(seconds)]);

// ---------------------------------------------------------------------------------------------------------------
// What both programs read.

// Not in /tmp for the guest: the nightly that it runs at the end empties /tmp.
const work = mkdtempSync(mode === "host" ? "/tmp/symbol-cache-probe-" : join(homedir(), "symbol-cache-probe-"));

/** The capacity of the Data volume as Foundation gives it. "Important usage" counts what macOS can purge as free. */
function capacity(title) {
  group(title);
  const jxa = join(work, "capacity.js");
  writeFileSync(
    jxa,
    `ObjC.import("Foundation");
var url = $.NSURL.fileURLWithPath("/System/Volumes/Data");
var names = ["NSURLVolumeTotalCapacityKey", "NSURLVolumeAvailableCapacityKey", "NSURLVolumeAvailableCapacityForImportantUsageKey", "NSURLVolumeAvailableCapacityForOpportunisticUsageKey"];
var out = {};
names.forEach(function (name) {
  try {
    var value = Ref();
    var ok = url.getResourceValueForKeyError(value, name, null);
    out[name] = ok ? ObjC.unwrap(value[0]) : "no value";
  } catch (error) {
    out[name] = "error: " + error;
  }
});
try {
  var attributes = $.NSFileManager.defaultManager.attributesOfFileSystemForPathError("/System/Volumes/Data", null);
  out.NSFileSystemFreeSize = ObjC.unwrap(attributes.objectForKey("NSFileSystemFreeSize"));
  out.NSFileSystemSize = ObjC.unwrap(attributes.objectForKey("NSFileSystemSize"));
} catch (error) {
  out.attributesOfFileSystem = "error: " + error;
}
JSON.stringify(out);
`,
  );
  const said = run("", "/usr/bin/osascript", ["-l", "JavaScript", jxa], { timeout: 120_000 }).trim();
  let values;
  try {
    values = JSON.parse(said);
  } catch {}
  const number = value => (typeof value === "number" ? value : NaN);
  if (!values || !Number.isFinite(number(values.NSURLVolumeAvailableCapacityForImportantUsageKey))) {
    const swift = join(work, "capacity.swift");
    writeFileSync(
      swift,
      `import Foundation
let url = URL(fileURLWithPath: "/System/Volumes/Data")
let values = try url.resourceValues(forKeys: [.volumeTotalCapacityKey, .volumeAvailableCapacityKey, .volumeAvailableCapacityForImportantUsageKey, .volumeAvailableCapacityForOpportunisticUsageKey])
print("{\\"NSURLVolumeTotalCapacityKey\\": \\(values.volumeTotalCapacity ?? -1), \\"NSURLVolumeAvailableCapacityKey\\": \\(values.volumeAvailableCapacity ?? -1), \\"NSURLVolumeAvailableCapacityForImportantUsageKey\\": \\(values.volumeAvailableCapacityForImportantUsage ?? -1), \\"NSURLVolumeAvailableCapacityForOpportunisticUsageKey\\": \\(values.volumeAvailableCapacityForOpportunisticUsage ?? -1)}")
`,
    );
    // The module cache of the compiler goes into the folder that this program removes.
    const again = run("", "/usr/bin/swift", ["-module-cache-path", join(work, "module-cache"), swift], {
      timeout: 300_000,
    }).trim();
    try {
      values = JSON.parse(again);
    } catch {}
  }
  if (values) {
    const available = number(values.NSURLVolumeAvailableCapacityKey);
    const important = number(values.NSURLVolumeAvailableCapacityForImportantUsageKey);
    const opportunistic = number(values.NSURLVolumeAvailableCapacityForOpportunisticUsageKey);
    const GiB = value => `${(value / 2 ** 30).toFixed(2)} GiB`;
    console.log(
      `available ${GiB(available)}; for important usage ${GiB(important)}; for opportunistic usage ${GiB(opportunistic)}; ` +
        `so macOS counts ${GiB(important - available)} as space that it can purge; df says ${GiB(availableKiB() * 1024)} available`,
    );
  }
  return values;
}

/** What CacheDelete says it can give back, in all and for each service. Private calls that only ask; tried, no more. */
function purgeableByService() {
  sh(
    "The services of CacheDelete that name a symbol cache, the FSEvents log or Spotlight",
    `ls /System/Library/CacheDelete 2>&1 | wc -l; ls /System/Library/CacheDelete /Library/CacheDelete 2>&1 | grep -i -E 'symbol|fsevent|spotlight|mds|corespotlight|crash|diagnos|log' | head -40
     for plist in /System/Library/CacheDelete/*oresymbolication*; do echo "== $plist"; plutil -p "$plist" 2>&1 | head -40; done`,
  );
  run(
    "What CacheDelete says it can give back (private calls that only ask; tried, no more)",
    "/usr/bin/env",
    ["PYTHONDONTWRITEBYTECODE=1", "python3", fileURLToPath(new URL("darwin-cachedelete-probe.py", import.meta.url))],
    { timeout: 420_000 },
  );
}

function symbolscacheAsThisUser(title) {
  group(title);
  sh(
    "",
    `ls -lO /usr/bin/symbolscache 2>&1; codesign -dv /usr/bin/symbolscache 2>&1 | grep -E 'Identifier|Format' | head -3`,
  );
  sh("", `echo "== symbolscache --help"; symbolscache --help 2>&1 | head -40`, { timeout: 45_000 });
  sh("", `echo "== symbolscache status"; symbolscache status 2>&1 | head -40`, { timeout: 120_000 });
  sh(
    "",
    `echo "== symbolscache list: $(symbolscache list 2>/dev/null | wc -l) lines; the first 12:"; symbolscache list 2>&1 | head -12 | cut -c1-240
     echo "== the largest 12 of this user"; symbolscache list --sort size 2>&1 | tail -13 | cut -c1-240`,
    { timeout: 240_000 },
  );
}

function machine() {
  sh(
    "Machine",
    `date -u; date; hostname; sw_vers; uname -m; uptime; id
     echo "agent: \${BUILDKITE_AGENT_NAME:-none}"
     echo "== csrutil status"; csrutil status 2>&1
     echo "== df"; df -k /System/Volumes/Data
     echo "== Spotlight"; mdutil -s /System/Volumes/Data 2>&1
     echo "== the cache folder, as this user"
     ls -ldTOe@ /System/Library/Caches /System/Library/Caches/com.apple.coresymbolicationd ${cache} 2>&1
     ls -laTO@ ${cache} 2>&1 | head -8
     echo "== what System Integrity Protection leaves out below /System/Library/Caches"
     grep -n -i -E 'Library/Caches|coresymbolication' /System/Library/Sandbox/rootless.conf 2>&1 | head -20
     echo "== the daemons"; ps -Ao user,pid,etime,time,rss,comm | grep -E 'coresymbolicationd|ReportCrash|symbolsd|deleted|fseventsd|mds_stores' | grep -v grep
     echo "== the FSEvents log"; ls -ldT /System/Volumes/Data/.fseventsd 2>&1`,
  );
}

if (mode === "host") {
  // -------------------------------------------------------------------------------------------------------------
  // More jobs than hosts ask for the same agents. A job that lands on a host that another job of this build has
  // measured waits, so that the last job is left for the host that was busy.
  const host = hostname().replace(/\.local$/, "");
  const hostGroup = process.env.BUN_PROBE_GROUP || "local";
  const expectedHosts = Number(process.env.BUN_PROBE_HOSTS || "0");
  if (isBuildkite && expectedHosts > 0 && metaData("exists", `symbol-probe-claimed-${host}`).status === 0) {
    group(`${host} is measured already: this job only waits for the other hosts of ${hostGroup}`, true);
    const deadline = Date.now() + Number(process.env.BUN_PROBE_HOLD_MINUTES || "6") * 60_000;
    const prefix = `symbol-probe-done-${hostGroup}-`;
    for (;;) {
      const keys = (metaData("keys").stdout ?? "").split("\n").filter(key => key.startsWith(prefix));
      console.log(
        `${new Date().toISOString()} measured: ${keys.map(key => key.slice(prefix.length)).join(", ") || "none"}`,
      );
      if (keys.length >= expectedHosts || Date.now() > deadline) break;
      pause(20);
    }
    rmSync(work, { recursive: true, force: true });
    process.exit(0);
  }
  metaData("set", `symbol-probe-claimed-${host}`, process.env.BUILDKITE_JOB_ID ?? "local");

  machine();
  symbolscacheAsThisUser("symbolscache, as the user of the agent (status and list only)");
  capacity("The capacity of the Data volume, and what macOS counts as space that it can purge");
  sh("system_profiler SPStorageDataType", `system_profiler SPStorageDataType -json 2>&1 | head -80`, {
    timeout: 180_000,
  });
  purgeableByService();
  sh(
    "The nightly of this host",
    `plist=/Library/LaunchDaemons/com.buildkite.cleanup.plist
     ls -lT "$plist" 2>&1; shasum -a 256 "$plist" 2>&1
     echo "== its script"; plutil -extract ProgramArguments.2 raw "$plist" 2>&1
     echo "== its time"; plutil -extract StartCalendarInterval json -o - "$plist" 2>&1; echo
     echo "== other nightlies"; ls -lT /Library/LaunchDaemons 2>&1 | grep -v -E ' com\\.(apple|tailscale)' | head -30`,
  );
  sh("Who can be root without a password: names only, nothing is tried", `ls -la /private/etc/sudoers.d 2>&1; id -Gn`);
  sh(
    "launchd: what is disabled, and the crash reporter",
    `echo "== launchctl print-disabled system"; launchctl print-disabled system 2>&1 | head -60
     echo "== launchctl print-disabled user/$(id -u)"; launchctl print-disabled user/$(id -u) 2>&1 | head -30
     for service in system/com.apple.ReportCrash.Root user/$(id -u)/com.apple.ReportCrash gui/$(id -u)/com.apple.ReportCrash system/com.apple.coresymbolicationd; do
       echo "== launchctl print $service"; launchctl print "$service" 2>&1 | grep -E '^[[:space:]]*(state|program|path|type|runs|last exit|pid|disabled|enabled)|Could not|Bad request' | head -14
     done`,
  );
  sh(
    "Stores of the user: sizes",
    `du -sk "$HOME/Library/Caches/Homebrew" "$HOME/Library/Caches/com.apple.python" "$HOME/Library/Caches/com.apple.python/private" /opt/rust/toolchains/* "$HOME/.bun/install/cache" 2>&1`,
    { timeout: 600_000 },
  );
  sh("df, after the readings", "df -k /System/Volumes/Data");
  // The jobs that wait for this host do not wait for the system log.
  metaData("set", `symbol-probe-done-${hostGroup}-${host}`, new Date().toISOString());
  // What the system log has about a time in which the volume got space back: "from-to" in seconds since 1970.
  for (const window of (process.env.BUN_PROBE_LOG_WINDOWS || "").split(",").filter(Boolean)) {
    const [from, to] = window.split("-").map(Number);
    sh(
      `The system log from ${new Date(from * 1000).toISOString()} to ${new Date(to * 1000).toISOString()}: deleted, fseventsd, coresymbolicationd`,
      `out=${work}/log.txt
       log show --start @${from} --end @${to} --style compact --info \\
         --predicate 'process == "deleted" OR process == "fseventsd" OR process == "coresymbolicationd" OR process == "deleted_helper" OR subsystem == "com.apple.cache_delete"' 2>&1 | cut -c1-420 > "$out"
       echo "lines: $(wc -l < "$out")"; head -3 "$out"
       echo "== lines by process"; awk 'NR > 1 {print $4}' "$out" | cut -d'[' -f1 | sort | uniq -c | sort -rn | head -12
       echo "== fseventsd"; grep -E ' fseventsd' "$out" | head -60
       echo "== coresymbolicationd"; grep -E ' coresymbolicationd' "$out" | head -60
       echo "== lines about a purge, a threshold or an urgency"
       grep -i -E 'purg|urgen|threshold|low disk|low space|free space|reclaim|freed|bytes|shortfall|fsevent|coresymbol|symbol' "$out" | grep -v -E ' (fseventsd|coresymbolicationd)' | head -220
       rm -f "$out"`,
      { timeout: 840_000, most: 500 },
    );
  }
  sh(
    "The system log of the last 2 hours: coresymbolicationd",
    `log show --last 2h --style compact --info --predicate 'process == "coresymbolicationd"' 2>&1 | cut -c1-420 > ${work}/log.txt
     echo "lines: $(wc -l < ${work}/log.txt)"; head -40 ${work}/log.txt; echo ...; tail -40 ${work}/log.txt; rm -f ${work}/log.txt`,
    { timeout: 420_000, most: 200 },
  );
  rmSync(work, { recursive: true, force: true });
  process.exit(0);
}

if (mode !== "guest" && mode !== "handoff") {
  console.log(`usage: ${process.argv[1]} host|guest|handoff`);
  process.exit(1);
}

// ---------------------------------------------------------------------------------------------------------------
// The guest of a tart agent. Nothing here runs on a machine that lasts.

group("The guest", true);
sh(
  "",
  `sysctl -n hw.model kern.hv_vmm_present 2>&1; echo "HOME=$HOME"; echo "checkout=$BUILDKITE_BUILD_CHECKOUT_PATH"; echo "agent: \${BUILDKITE_AGENT_NAME:-none}"`,
);
// The checks come before any sudo: on a machine that is not the guest, this program does not ask for root.
const tartGuest =
  homedir() === "/Users/admin" &&
  !!process.env.BUILDKITE_BUILD_CHECKOUT_PATH?.startsWith("/Users/admin/work") &&
  spawnSync("/usr/sbin/sysctl", ["-n", "kern.hv_vmm_present"], { encoding: "utf8" }).stdout.trim() === "1";
if (!tartGuest) {
  console.log("This is not the guest of a tart agent: nothing is done.");
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}
const sudo = spawnSync("/usr/bin/sudo", ["-n", "true"], { encoding: "utf8" });
console.log(`sudo -n true: exit ${sudo.status} ${(sudo.stderr ?? "").trim()}`);
if (sudo.status !== 0) {
  console.log("The user of the guest has no sudo without a password: nothing is done.");
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}

machine();
const asRoot = title =>
  sh(
    title,
    `echo "== the folder, as root"; sudo ls -laTO@ ${cache} 2>&1; echo "allocated: $(sudo du -sk ${cache} 2>&1)"
     echo "== symbolscache status, as this user"; symbolscache status 2>&1 | head -30
     echo "== symbolscache status, as root"; sudo symbolscache status 2>&1 | head -30
     echo "== symbolscache list: this user $(symbolscache list 2>/dev/null | wc -l) lines, root $(sudo symbolscache list 2>/dev/null | wc -l) lines; the last 6 of root:"; sudo symbolscache list 2>&1 | tail -6 | cut -c1-240
     echo "== the daemon"; ps -Ao user,pid,etime,time,rss,comm | grep -E 'coresymbolicationd|ReportCrash' | grep -v grep
     echo "== df"; df -k /System/Volumes/Data | tail -1`,
    { timeout: 240_000 },
  );
symbolscacheAsThisUser("symbolscache, as the user of the guest");
asRoot("Before any crash");
capacity("The capacity of the Data volume, before any crash");

const reading = label => {
  spawnSync("/bin/sync");
  const at = { label, time: Date.now(), used: usedKiB() };
  console.log(`${new Date(at.time).toISOString()}  ${label.padEnd(52)} used: ${at.used} KiB`);
  return at;
};
const between = (a, b) => `${((b.used - a.used) / 1024).toFixed(1)} MiB more used`;

group("The executable: a profile build of bun that this guest has not seen", true);
let original;
try {
  const build = process.env.BUN_PROBE_CRASH_BUILD;
  const downloaded = spawnSync(
    "buildkite-agent",
    [
      "artifact",
      "download",
      "bun-darwin-aarch64-profile.zip",
      `${work}/`,
      "--build",
      build,
      "--step",
      "darwin-aarch64-build-bun",
    ],
    { stdio: "inherit", timeout: 600_000 },
  );
  console.log(`download: exit ${downloaded.status ?? downloaded.signal}`);
  const unzipped = spawnSync("/usr/bin/unzip", ["-q", "-o", join(work, "bun-darwin-aarch64-profile.zip"), "-d", work], {
    stdio: "inherit",
    timeout: 300_000,
  });
  console.log(`unzip: exit ${unzipped.status ?? unzipped.signal}`);
  rmSync(join(work, "bun-darwin-aarch64-profile.zip"), { force: true });
  original = join(work, "bun-darwin-aarch64-profile", "bun-profile");
  if (!existsSync(original)) throw new Error("no bun-profile in the archive");
} catch (error) {
  console.log(`no profile build (${error?.message ?? error}): the bun of the guest is used`);
  original = join(work, "bun-of-the-guest");
  spawnSync("/bin/sh", ["-c", `cp "$(command -v bun)" "${original}"`]);
}
sh(
  "",
  `ls -la "${original}"; dwarfdump --uuid "${original}" 2>&1; echo "symbols: $(nm "${original}" 2>/dev/null | wc -l)"`,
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
  const signed = spawnSync("/usr/bin/codesign", ["--force", "--sign", "-", "--preserve-metadata=entitlements", file], {
    encoding: "utf8",
    timeout: 300_000,
  });
  return `codesign: exit ${signed.status ?? signed.signal} ${(signed.stderr ?? "").trim().slice(0, 200)}`;
};
let copies = 0;
/** A copy of the executable that no cache has an entry for. */
const another = () => {
  const to = join(work, `probe-copy-${++copies}`);
  const cloned = spawnSync("/bin/cp", ["-c", one, to], { encoding: "utf8" });
  if (cloned.status !== 0) throw new Error(`cp -c: ${cloned.stderr}`);
  console.log(`  ${to}: UUID ${withAnotherUuid(to)}; ${sign(to)}`);
  return to;
};
const reportFolders = ["/Library/Logs/DiagnosticReports", join(homedir(), "Library/Logs/DiagnosticReports")];
const reportsNow = () =>
  reportFolders.flatMap(folder => {
    try {
      return readdirSync(folder).map(name => join(folder, name));
    } catch {
      return [];
    }
  });
const environment = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: work,
  BUN_DEBUG_QUIET_LOGS: "1",
  BUN_ENABLE_CRASH_REPORTING: "0",
  NO_COLOR: "1",
};
let reportWait = 90;
// The crash reporter can give a report another name after it is listed.
const sizeOf = file => {
  try {
    return lstatSync(file).size;
  } catch {
    return "size not read: it has another name now";
  }
};
const crash = (label, file, wait = reportWait) => {
  const had = new Set(reportsNow());
  const before = reading(`before: ${label}`);
  const began = Date.now();
  const ran = spawnSync(file, ["-e", "process.abort()"], {
    encoding: "utf8",
    timeout: 120_000,
    stdio: ["ignore", "pipe", "pipe"],
    env: environment,
    cwd: work,
  });
  const exited = Date.now();
  if (ran.error) {
    console.log(`  => ${ran.error}`);
    return;
  }
  let report;
  const deadline = Date.now() + wait * 1000;
  while (!report && Date.now() < deadline) {
    report = reportsNow().find(name => !had.has(name) && name.split("/").pop().startsWith(file.split("/").pop()));
    if (!report) pause(1);
  }
  const seen = Date.now();
  // A guest that wrote no report for one crash is not waited on for so long again.
  if (!report) reportWait = 25;
  pause(10);
  const after = reading(`after: ${label}`);
  console.log(
    `  => exit ${ran.status ?? ran.signal} after ${((exited - began) / 1000).toFixed(1)} s; ` +
      `${report ? `${report} (${sizeOf(report)} bytes) ${((seen - exited) / 1000).toFixed(0)} s after the exit` : `no report in ${wait} s`}; ` +
      `${between(before, after)}`,
  );
  return after;
};

const one = join(work, "probe-one");
spawnSync("/bin/mv", [original, one]);

// The stand-ins for the restart of the nightly, which has /usr/local/bin first in its PATH.
const marker = join(homedir(), "nightly-probe.txt");
const standIns = () => {
  const stub = join(work, "stub");
  writeFileSync(stub, `#!/bin/sh\necho "$(date -u +%FT%TZ) $(basename "$0") $* as uid $(id -u)" >> ${marker}\n`);
  sh(
    "",
    `sudo install -m 755 ${stub} /usr/local/bin/shutdown && sudo install -m 755 ${stub} /usr/local/bin/reboot; echo "stand-ins: exit $?"
     PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin command -v shutdown reboot`,
  );
  return (
    spawnSync("/bin/sh", ["-c", "PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin command -v shutdown"], {
      encoding: "utf8",
    }).stdout.trim() === "/usr/local/bin/shutdown"
  );
};

if (mode === "handoff") {
  // The two steps that the Notes of #49830 give to the person with root, from the files that have their text.
  const step1 = fileURLToPath(new URL("darwin-symbol-cache-probe-handoff-1.sh", import.meta.url));
  const step2 = fileURLToPath(new URL("darwin-symbol-cache-probe-handoff-2.sh", import.meta.url));
  const mainPlist = fileURLToPath(new URL("darwin-symbol-cache-probe.main.plist", import.meta.url));
  const plist = "/Library/LaunchDaemons/com.buildkite.cleanup.plist";
  try {
    group("1. A crash, so that the cache has an entry of this guest", true);
    crash("1a: a new executable, first crash", one);
    asRoot("Before step 1");

    group("2. Step 1 of the handoff: the space", true);
    const beforeStep1 = reading("before: step 1");
    sh("", `cat ${step1}; echo "== it runs"; sh -x ${step1} 2>&1`, { timeout: 240_000 });
    pause(5);
    console.log(`  => ${between(beforeStep1, reading("after: step 1"))}`);
    sh(
      "",
      `echo "entries left in the folder: $(sudo ls -A ${cache} | wc -l)"; echo "the daemon: $(pgrep -x coresymbolicationd | tr '\n' ' ')"`,
    );
    asRoot("After step 1");

    group("3. A crash after step 1: the daemon starts again and writes a new file", true);
    crash("3a: a copy with another UUID", another());
    asRoot("After that crash");

    group("4. Step 2 of the handoff: the nightly of main, as a host has it, becomes the nightly of #49830", true);
    if (!standIns()) throw new Error("the stand-in for shutdown is not first in the PATH of the nightly");
    sh(
      "The guest gets the nightly of main, loaded as on a host",
      `shasum -a 256 ${mainPlist}
       sudo install -m 644 -o root -g wheel ${mainPlist} ${plist}; echo "install: exit $?"
       sudo launchctl bootstrap system ${plist}; echo "bootstrap: exit $?"
       ls -l ${plist}; sudo launchctl print system/com.buildkite.cleanup 2>&1 | grep -E '^[[:space:]]*(state|runs|last exit code) ' | head -4`,
    );
    sh("", `cat ${step2}; echo "== it runs"; sh -x ${step2} 2>&1; echo "step 2: exit $?"`, { timeout: 240_000 });
    sh(
      "Step 3 of the handoff: the check",
      `ls -l ${plist} /var/root/com.buildkite.cleanup.plist.main 2>&1; sudo ls -l /var/root/com.buildkite.cleanup.plist.main
       echo "lines with coresymbolicationd in the script: $(plutil -extract ProgramArguments.2 raw ${plist} | grep -c coresymbolicationd)"
       cmp ${plist} ${fileURLToPath(new URL("darwin-symbol-cache-probe.plist", import.meta.url))} && echo "the file is the plist that install() of #49830 writes, byte for byte"
       sudo launchctl print system/com.buildkite.cleanup 2>&1 | grep -E '^[[:space:]]*(state|runs|last exit code|program) ' | head -5`,
    );

    group("5. The new nightly runs once, with stand-ins for the restart", true);
    sh(
      "",
      `mkdir -p /tmp/nightly-probe-folder && touch /var/tmp/nightly-probe-file; echo "entries in the cache folder: $(sudo ls -A ${cache} | wc -l)"`,
    );
    const beforeNightly = reading("before: the nightly");
    sh(
      "",
      `sudo launchctl kickstart -p system/com.buildkite.cleanup; echo "kickstart: exit $?"
       for i in $(seq 1 90); do [ -s ${marker} ] && break; sleep 1; done
       echo "== what the stand-ins wrote"; cat ${marker} 2>&1
       echo "== the job"; sudo launchctl print system/com.buildkite.cleanup 2>&1 | grep -E '^[[:space:]]*(state|runs|last exit code) ' | head -4
       echo "entries in the cache folder: $(sudo ls -A ${cache} | wc -l)"
       echo "left in /tmp: $(ls -A /tmp | wc -l) entries; left in /var/tmp: $(ls -A /var/tmp | wc -l) entries"`,
      { timeout: 240_000 },
    );
    pause(5);
    console.log(`  => ${between(beforeNightly, reading("after: the nightly, the daemon still runs"))}`);
    sh("", `sudo symbolscache shutdown 2>&1; sleep 5; echo "the daemon: $(pgrep -x coresymbolicationd | tr '\n' ' ')"`);
    console.log(`  => ${between(beforeNightly, reading("after: the daemon ended, as the restart ends it"))}`);
    asRoot("After the nightly");
  } catch (error) {
    console.log(`the trial failed: ${error?.stack ?? error}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  process.exit(0);
}

try {
  group("1. Crashes of executables that the guest has not seen", true);
  crash("1a: a new executable, first crash", one);
  crash("1b: the same file, second crash", one);
  asRoot("After the first executable");
  const two = another();
  crash("1c: a copy with another UUID", two);
  const three = another();
  crash("1d: a copy with a third UUID", three);
  asRoot("After three executables");
  sh(
    "The entries of the executables, and the entries that list shows only when it is asked for the replaced ones",
    `echo "== the largest 8 that root lists"; sudo symbolscache list --sort size 2>&1 | tail -9 | cut -c1-200
     echo "== list --replaced, as root: $(sudo symbolscache list --replaced 2>/dev/null | wc -l) lines; the largest 8:"; sudo symbolscache list --replaced --sort size 2>&1 | tail -9 | cut -c1-200`,
    { timeout: 240_000 },
  );
  capacity("The capacity of the Data volume, after three executables");
  purgeableByService();

  group("2. symbolscache delete, as the user of the guest (not root)", true);
  const beforeUserDelete = reading("before: symbolscache delete as this user");
  sh(
    "",
    `symbolscache delete > ${work}/said.txt 2>&1; echo "symbolscache delete: exit $?"; head -20 ${work}/said.txt`,
    { timeout: 240_000 },
  );
  pause(5);
  console.log(`  => ${between(beforeUserDelete, reading("after: symbolscache delete as this user"))}`);
  asRoot("After symbolscache delete as this user");

  group("3. The removal of #49830, as root, in the shell and with the PATH of the nightly", true);
  const four = another();
  crash("3a: a copy with a fourth UUID, so that the cache has an entry", four);
  asRoot("Before the removal");
  sh(
    "What the daemon has open, before the removal",
    `sudo lsof -p "$(pgrep -x coresymbolicationd | head -1)" 2>&1 | grep -v -E ' (txt|cwd|rtd) ' | head -30`,
  );
  sh(
    "The form that an earlier text of #49830 gave: the shell of the user expands the *, then sudo runs rm",
    `sudo rm -rf ${cache}/*; echo "sudo rm -rf <folder>/*: exit $?"; echo "entries left: $(sudo ls -A ${cache} | wc -l)"`,
  );
  const beforeRemoval = reading("before: the removal");
  sh(
    "",
    `sudo /bin/sh -c 'PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin; { rm -rf /System/Volumes/Data/System/Library/Caches/com.apple.coresymbolicationd/* || true; } && echo "the group is done: exit $?"'`,
  );
  const afterRemoval = reading("after: the removal, the daemon still runs");
  console.log(`  => ${between(beforeRemoval, afterRemoval)}`);
  sh("", `echo "entries left: $(sudo ls -A ${cache} | wc -l)"`);
  asRoot("After the removal, the daemon still runs");
  sh(
    "What the daemon has open, after the removal",
    `sudo lsof -p "$(pgrep -x coresymbolicationd | head -1)" 2>&1 | grep -v -E ' (txt|cwd|rtd) ' | head -30`,
  );

  group("4. A crash between the removal and the restart", true);
  const five = another();
  crash("4a: a copy with a fifth UUID, the daemon still has the removed file", five);
  asRoot("After that crash");

  group("5. The daemon ends, as at a restart of the machine", true);
  const beforeEnd = reading("before: the daemon ends");
  sh("", `sudo killall coresymbolicationd 2>&1; echo "killall: exit $?"; sleep 5; pgrep -l coresymbolicationd; true`);
  const afterEnd = reading("after: the daemon ended");
  console.log(`  => ${between(beforeEnd, afterEnd)}; against before the removal: ${between(beforeRemoval, afterEnd)}`);
  asRoot("After the daemon ended");

  group("6. Crashes with an empty cache", true);
  const six = another();
  crash("6a: a copy with a sixth UUID, first crash after the cache was emptied", six);
  crash("6b: the first executable again: its entry was removed", one);
  crash("6c: the first executable once more", one);
  asRoot("After the crashes with an empty cache");

  group("7. symbolscache delete, as root, with the daemon running", true);
  const beforeRootDelete = reading("before: sudo symbolscache delete --quiet");
  sh(
    "",
    `sudo symbolscache delete --quiet > ${work}/said.txt 2>&1; echo "sudo symbolscache delete --quiet: exit $?"; head -20 ${work}/said.txt`,
    { timeout: 240_000 },
  );
  pause(5);
  const afterQuietDelete = reading("after: sudo symbolscache delete --quiet");
  console.log(`  => ${between(beforeRootDelete, afterQuietDelete)}`);
  asRoot("After symbolscache delete --quiet as root");
  sh(
    "",
    `sudo symbolscache delete > ${work}/said.txt 2>&1; echo "sudo symbolscache delete: exit $?"; head -20 ${work}/said.txt`,
    { timeout: 240_000 },
  );
  pause(5);
  const afterRootDelete = reading("after: sudo symbolscache delete");
  console.log(`  => ${between(beforeRootDelete, afterRootDelete)}`);
  asRoot("After symbolscache delete as root");
  const beforeCompact = reading("before: sudo symbolscache compact");
  sh(
    "",
    `sudo symbolscache compact > ${work}/said.txt 2>&1; echo "sudo symbolscache compact: exit $?"; head -20 ${work}/said.txt`,
    {
      timeout: 240_000,
    },
  );
  pause(5);
  console.log(`  => ${between(beforeCompact, reading("after: sudo symbolscache compact"))}`);
  asRoot("After symbolscache compact as root");
  const seven = another();
  crash("7a: a copy with a seventh UUID, after symbolscache delete", seven);
  asRoot("After that crash");
  capacity("The capacity of the Data volume, near the end");

  group("8. The nightly of #49830, as launchd runs it: the plist that install() writes, with no restart", true);
  const plist = fileURLToPath(new URL("darwin-symbol-cache-probe.plist", import.meta.url));
  const marker = join(homedir(), "nightly-probe.txt");
  const stub = join(work, "stub");
  // The script of the nightly has /usr/local/bin first in its PATH, so these stand in for the restart.
  writeFileSync(stub, `#!/bin/sh\necho "$(date -u +%FT%TZ) $(basename "$0") $* as uid $(id -u)" >> ${marker}\n`);
  sh(
    "",
    `shasum -a 256 ${plist}; plutil -lint ${plist}
     sudo install -m 755 ${stub} /usr/local/bin/shutdown && sudo install -m 755 ${stub} /usr/local/bin/reboot; echo "stubs: exit $?"
     PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin command -v shutdown reboot
     sudo install -m 644 -o root -g wheel ${plist} /Library/LaunchDaemons/com.buildkite.cleanup.plist; echo "plist: exit $?"
     ls -l /Library/LaunchDaemons/com.buildkite.cleanup.plist; shasum -a 256 /Library/LaunchDaemons/com.buildkite.cleanup.plist
     mkdir -p /tmp/nightly-probe-folder && touch /tmp/nightly-probe-folder/file /var/tmp/nightly-probe-file; ls -d /tmp/nightly-probe-folder /var/tmp/nightly-probe-file
     echo "entries in the cache folder: $(sudo ls -A ${cache} | wc -l)"`,
  );
  const stubsInPlace =
    spawnSync("/bin/sh", ["-c", "PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin command -v shutdown"], {
      encoding: "utf8",
    }).stdout.trim() === "/usr/local/bin/shutdown";
  if (!stubsInPlace) {
    console.log("The stand-in for shutdown is not first in the PATH of the nightly: the nightly is not started.");
  } else {
    const beforeNightly = reading("before: the nightly");
    sh(
      "",
      `sudo launchctl bootstrap system /Library/LaunchDaemons/com.buildkite.cleanup.plist; echo "bootstrap: exit $?"
       sudo launchctl kickstart -p system/com.buildkite.cleanup; echo "kickstart: exit $?"
       for i in $(seq 1 90); do [ -s ${marker} ] && break; sleep 1; done
       echo "== what the stand-ins wrote"; cat ${marker} 2>&1
       echo "== the job"; sudo launchctl print system/com.buildkite.cleanup 2>&1 | grep -E '^[[:space:]]*(state|runs|last exit code|program|pid) ' | head -8
       echo "entries in the cache folder: $(sudo ls -A ${cache} | wc -l)"
       echo "left in /tmp: $(ls -A /tmp | wc -l) entries; left in /var/tmp: $(ls -A /var/tmp | wc -l) entries"; ls -d /tmp/nightly-probe-folder /var/tmp/nightly-probe-file 2>&1`,
      { timeout: 240_000 },
    );
    pause(5);
    const afterNightly = reading("after: the nightly, the daemon was not stopped");
    console.log(`  => ${between(beforeNightly, afterNightly)}`);
    sh(
      "",
      `echo "the daemon before: $(pgrep -x coresymbolicationd | tr '\n' ' ')"
       sudo symbolscache shutdown > ${work}/said.txt 2>&1; echo "sudo symbolscache shutdown: exit $?"; head -5 ${work}/said.txt
       sleep 5; echo "the daemon 5 s later: $(pgrep -x coresymbolicationd | tr '\n' ' ')"`,
    );
    console.log(`  => ${between(beforeNightly, reading("after: symbolscache shutdown"))}`);
    sh(
      "",
      `sudo killall -9 coresymbolicationd 2>&1; echo "killall -9: exit $?"; sleep 5; echo "the daemon 5 s later: $(pgrep -x coresymbolicationd | tr '\n' ' ')"`,
    );
    console.log(`  => ${between(beforeNightly, reading("after: the daemon was killed, as the restart ends it"))}`);
    sh(
      "",
      `sudo launchctl bootout system/com.buildkite.cleanup; echo "bootout: exit $?"; sudo rm -f /Library/LaunchDaemons/com.buildkite.cleanup.plist /usr/local/bin/shutdown /usr/local/bin/reboot`,
    );
    asRoot("After the nightly");
  }

  group("9. The crash reporter switched off with launchctl", true);
  sh(
    "",
    `uid=$(id -u)
     for service in system/com.apple.ReportCrash.Root user/$uid/com.apple.ReportCrash gui/$uid/com.apple.ReportCrash; do
       echo "== $service before"; launchctl print "$service" 2>&1 | grep -E '^[[:space:]]*(state|program|pid) ' | head -4
     done
     sudo launchctl disable system/com.apple.ReportCrash.Root; echo "disable system/com.apple.ReportCrash.Root: exit $?"
     sudo launchctl bootout system/com.apple.ReportCrash.Root; echo "bootout system/com.apple.ReportCrash.Root: exit $?"
     for domain in user/$uid gui/$uid; do
       launchctl disable $domain/com.apple.ReportCrash; echo "disable $domain/com.apple.ReportCrash: exit $?"
       launchctl bootout $domain/com.apple.ReportCrash; echo "bootout $domain/com.apple.ReportCrash: exit $?"
     done
     sudo killall ReportCrash 2>/dev/null
     echo "== disabled now"; launchctl print-disabled system 2>&1 | grep -i crash; launchctl print-disabled user/$uid 2>&1 | grep -i crash; launchctl print-disabled gui/$uid 2>&1 | grep -i crash; true`,
  );
  const eight = another();
  sh("", `sysctl kern.coredump kern.corefile 2>&1; ls -la /cores 2>&1 | head; du -sk ${work} 2>&1`);
  crash("9a: a copy with an eighth UUID, the crash reporter is off", eight, 45);
  sh("", `ls -la /cores 2>&1 | head; du -sk ${work} 2>&1; ls -la ${work} | head -30`);
  asRoot("After the crash with the crash reporter off");
} catch (error) {
  console.log(`the experiment failed: ${error?.stack ?? error}`);
} finally {
  rmSync(work, { recursive: true, force: true });
  reading("after the folder of the experiment is removed");
}
