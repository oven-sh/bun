// What process and node:os tell about the process and the machine, besides that in ../process.js.

/** As in "processFact". */
const Fact = {
  EUID: 0,
  EGID: 1,
  RSS: 2,
  HEAP: 3,
  MEMORY_LIMIT: 4,
  FREE_MEMORY: 5,
  CORES: 6,
  CPUS: 7,
  MEMORY: 8,
  UPTIME: 9,
};
const fact = which => () => $sys.processFact(which);
const isInt32 = x => typeof x === "number" && x === (x | 0);
const none = () => [];

$provide("process.geteuid", fact(Fact.EUID));
$provide("process.getegid", fact(Fact.EGID));
$provide("process.getgroups", () => $sys.processGroups());
$provide("process.constrainedMemory", fact(Fact.MEMORY_LIMIT));
$provide("process.availableMemory", fact(Fact.FREE_MEMORY));
$provide("process._getActiveHandles", none);
$provide("process._getActiveRequests", none);
$provide("process.getActiveResourcesInfo", none);
$provide("process.isBun", true);
$provide("process.revision", $data.processRevision);
$provideLazily("process.features", () => $data.processFeatures);
$provideLazily("process.argv0", () => $sys.invokedName());
$provideLazily("process.title", () => $sys.invokedName());
$provideLazily("process.versions", () => $data.processVersions);
$provideLazily("process.execArgv", () => $sys.startupOptions());
$provideLazily("Bun.env", () => process.env);
$provideLazily("Bun.argv", () => process.argv);

function memoryUsage() {
  const usage = $prelude.engineLeads()
    ? { ...$leaveToEngine("process.memoryUsage") }
    : { rss: $sys.processFact(Fact.RSS), heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 };
  const [heap, buffers] = [$sys.processFact(Fact.HEAP), $prelude.sizeOfBuffers()];
  // The collector has four tables beside the heap, each with a byte for 128.
  usage.external += buffers + heap / 32;
  return ((usage.heapTotal += heap), (usage.heapUsed += heap), (usage.arrayBuffers += buffers), usage);
}
$provide("process.memoryUsage", Object.assign(memoryUsage, { rss: fact(Fact.RSS) }));
const isTime = x => typeof x === "number" && x >= 0 && x <= Number.MAX_SAFE_INTEGER;
const timeUser = (key, ofThread) => before => {
  const [user, system] = $sys.processUsage(ofThread);
  if (before === undefined) return { user, system };
  if (!isTime(before?.user) || !isTime(before.system)) return $leaveToEngine(key, before);
  return { user: user - before.user, system: system - before.system };
};
$provide("process.cpuUsage", timeUser("process.cpuUsage", false));
$provide("process.threadCpuUsage", timeUser("process.threadCpuUsage", true));
$provide("process.resourceUsage", function resourceUsage() {
  const usage = $sys.processUsage(false);
  return {
    userCPUTime: usage[0],
    systemCPUTime: usage[1],
    maxRSS: usage[2],
    sharedMemorySize: usage[3],
    unsharedDataSize: usage[4],
    unsharedStackSize: usage[5],
    minorPageFault: usage[6],
    majorPageFault: usage[7],
    swappedOut: usage[8],
    fsRead: usage[9],
    fsWrite: usage[10],
    ipcSent: usage[11],
    ipcReceived: usage[12],
    signalsCount: usage[13],
    voluntaryContextSwitches: usage[14],
    involuntaryContextSwitches: usage[15],
  };
});
$provide("process.umask", function umask(given) {
  const mask = typeof given === "string" && /^[0-7]{1,9}$/.test(given) ? parseInt(given, 8) : given;
  if (mask !== undefined)
    return isInt32(mask) && mask >= 0 ? $sys.swapUmask(mask) : $leaveToEngine("process.umask", mask);
  // A file that another thread makes meanwhile gets fewer permissions, not more.
  const current = $sys.swapUmask(0o077);
  return ($sys.swapUmask(current), current);
});
function lastDirectory() {
  try {
    return process.cwd();
  } catch {
    return "";
  }
}
$provide("process.chdir", function chdir(path) {
  // The engine remembers the directory.
  if ($prelude.engineHasStarted() || !path || !$isCString(path) || path.startsWith("/$" + "bunfs"))
    ($leaveToEngine("process.chdir", path), (path = "."));
  const errno = $sys.changeDirectory(path);
  if (errno) throw require("./errors").systemError(errno, "chdir", lastDirectory(), path);
  // This read does not count as the first.
  const entered = process.cwd();
  return ($sys.changeDirectory("."), entered);
});
$provide("Bun.sleepSync", function sleepSync(ms) {
  typeof ms === "number" && ms >= 0 && ms < 2 ** 31
    ? $sys.sleepFor($prelude.hooks.requests?.sendDuring(ms | 0) ?? ms | 0)
    : $leaveToEngine("Bun.sleepSync", ...arguments);
});
$provide("Bun.which", function which(name, options) {
  const { PATH = $sys.startupVariable("PATH") ?? "", cwd } = $optionsIn(options ?? {});
  if (![name, PATH, cwd === undefined ? "" : cwd].every($isCString) || name.length > 1024)
    return $leaveToEngine("Bun.which", ...arguments);
  return findProgram(PATH, cwd, name) ?? null;
});
/** The current directory may be gone, and is rarely needed. */
function findProgram(path, cwd, name) {
  const isRelative = name.includes("/") ? name[0] !== "/" : /(^|:)[^/:]/.test(path);
  return $sys.findProgram(path, cwd ?? (isRelative ? process.cwd() : ""), name);
}

// node:os

const convertible = f => ((f[Symbol.toPrimitive] = () => f()), f);
$provide("node:os.devNull", "/dev/null");
$provide("node:os.availableParallelism", convertible(fact(Fact.CORES)));
$provideAccessor("navigator.hardwareConcurrency", fact(Fact.CORES));
$provide("node:os.freemem", convertible(fact(Fact.FREE_MEMORY)));
$provide("node:os.totalmem", convertible(fact(Fact.MEMORY)));
$provide("node:os.uptime", convertible(fact(Fact.UPTIME)));
$provide(
  "node:os.machine",
  convertible(() => (process.arch === "x64" ? "x86_64" : "arm64")),
);
$provide(
  "node:os.version",
  convertible(() => $sys.kernelText("/proc/sys/kernel/version")?.trim() ?? $leaveToEngine("node:os.version")),
);
$provide(
  "node:os.loadavg",
  () => $sys.kernelText("/proc/loadavg")?.split(" ", 3).map(Number) ?? $leaveToEngine("node:os.loadavg"),
);
$provide("node:os.userInfo", function userInfo(options) {
  if (typeof options === "object" && !/^(utf-?8|undefined)$/.test(options?.encoding))
    return { ...$leaveToEngine("node:os.userInfo", options) };
  const [homedir, username, shell, uid, gid] = $sys.userEntry() ?? [
    require("node:os").homedir(),
    $sys.startupVariable("USER") ?? "unknown",
    $sys.startupVariable("SHELL") ?? "unknown",
    process.getuid(),
    process.getgid(),
  ];
  return { homedir, username, shell, uid, gid };
});
$provide("node:os.getPriority", function getPriority(given) {
  const pid = given === undefined ? 0 : given;
  const result = isInt32(pid) ? $sys.swapPriority(pid, false) : -1;
  return result < 0 ? $leaveToEngine("node:os.getPriority", pid) : 20 - result;
});
$provide("node:os.setPriority", (first, second) => {
  const [pid, priority] = second === undefined ? [0, first] : [first, second];
  if (!isInt32(pid) || !isInt32(priority) || priority < -20 || priority > 19 || $sys.swapPriority(pid, true, priority))
    $leaveToEngine("node:os.setPriority", first, second);
});
/** Most programs only count them. */
$provide("node:os.cpus", () => {
  let all;
  return Array.from({ length: $sys.processFact(Fact.CPUS) }, (_, n) => {
    const toJSON = () =>
      (all ??=
        require("./processors").readProcessors() ??
        $prelude.parseJSON($prelude.stringify($leaveToEngine("node:os.cpus"))))[n];
    const member = key => ({
      __proto__: null,
      get: () => toJSON()[key],
      set: x => void (toJSON()[key] = x),
      enumerable: true,
      configurable: true,
    });
    return Object.assign(
      Object.defineProperties({}, { model: member("model"), speed: member("speed"), times: member("times") }),
      { toJSON },
    );
  });
});
$provide("node:os.networkInterfaces", () => {
  const [all, out] = [$sys.interfaceAddresses(), {}];
  if (!all) return $leaveToEngine("node:os.networkInterfaces");
  for (const [name, address, netmask, bits, internal, scopeid] of all) {
    if (!netmask) continue;
    const hardware = all.find(other => !other[2] && other[0] === name.split(":")[0])?.[1] ?? Buffer.alloc(6);
    const mac = hardware.toString("hex").match(/../g).join(":");
    const entry = { address, cidr: `${address}/${bits}`, netmask, family: "IPv4", mac, internal };
    (out[name] ??= []).push(scopeid === undefined ? entry : { ...entry, family: "IPv6", scopeid });
  }
  return out;
});

// The "memoryPressure" event

const [URGENT, STALL] = [2, 150000];
let pressure;
function watchPressure(emit) {
  if (pressure) (pressure.want(0), $sys.closeDescriptor(pressure.fd), (pressure = undefined));
  if (!emit) return;
  const group = /^0::(.*)/m.exec($sys.kernelText("/proc/self/cgroup"))?.[1];
  for (const path of ["/proc/pressure/memory", `/sys/fs/cgroup${group}/memory.pressure`]) {
    const total = () => +/^some .*total=(\d+)/m.exec($sys.kernelText(path))?.[1];
    let last = total();
    const fd = $sys.openPressureTrigger(path);
    if (fd < 0) continue;
    pressure = new (require("./loop").Watch)(fd, events => {
      if (events !== URGENT) return watchPressure(false);
      if (!(total() - last < STALL)) ((last = total()), emit("memoryPressure", "critical"));
    });
    return pressure.inBackground().want(URGENT);
  }
}

module.exports = { findProgram, watchPressure };
