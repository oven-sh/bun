"use strict";
// What node:os finds in native code
const errors = require("internal/errors");
const read = path => binding.readText(path).trim();
function readIfAny(path) {
  try {
    return read(path);
  } catch {
    return "";
  }
}
const int32 = (v, name, least = -2147483648, most = 2147483647) => errors.expectInteger(v, name, least, most);

function speedOf(i) {
  return Math.floor(readIfAny(`/sys/devices/system/cpu/cpu${i}/cpufreq/scaling_cur_freq`) / 1000);
}

function cpus() {
  const lines = (readIfAny("/proc/stat") || "cpu0 0 0 0 0 0 0").split("\n").filter(line => /^cpu\d/.test(line));
  const described = readIfAny("/proc/cpuinfo").split("\n\n");
  return lines.map((line, i) => {
    const [user, nice, sys, idle, , irq] = line.split(" ").slice(1).map(n => n * 10);
    const model = /^model name\t: (.*)$/m.exec(described[i] ?? "")?.[1] ?? "unknown";
    return { times: { user, nice, sys, idle, irq }, model, speed: speedOf(i) };
  });
}

function aboutPriority(syscall, act) {
  try {
    return act();
  } catch ({ errno, code }) {
    const message = require("constants")[binding.privateName("groups")].errorMap().get(errno)[1];
    const e = new Error(`A system error occurred: ${syscall} returned ${code} (${message})`);
    throw Object.assign(e, { name: "SystemError", code: "ERR_SYSTEM_ERROR", info: { code, syscall, message, errno }, syscall, errno });
  }
}

let home;

function homedir() {
  return (home ??= binding.getenv("HOME") ?? "") || require("internal/process-system").homeOf(binding.geteuid());
}

/** The directories of the control groups that the process is in, and whether they are of the first version */
function groupsFor(controller) {
  const lines = readIfAny("/proc/self/cgroup").split("\n").map(line => line.split(":"));
  const old = lines.find(([, names]) => names?.split(",").includes(controller));
  const parts = ((old ?? lines.find(([id]) => id === "0"))?.slice(2).join(":") ?? "").split("/").filter(Boolean);
  const root = old ? "/sys/fs/cgroup/" + controller : "/sys/fs/cgroup";
  return [[...parts, ""].map((_, i) => [root, ...parts.slice(0, i), ""].join("/")), old !== undefined];
}

const numbersIn = path => readIfAny(path).split(/\s+/).map(Number);
const least = all => Math.min(...all.filter(n => n > 0));

function allowedCpus() {
  const list = /^Cpus_allowed_list:\s*(.*)/m.exec(readIfAny("/proc/self/status"))?.[1] ?? (readIfAny("/sys/devices/system/cpu/online") || "0");
  const ranges = list.split(",").map(range => range.split("-"));
  const [groups, isOld] = groupsFor("cpu");
  const quotas = groups.map(at => (isOld ? [numbersIn(at + "cpu.cfs_quota_us")[0], numbersIn(at + "cpu.cfs_period_us")[0]] : numbersIn(at + "cpu.max")));
  const bound = ranges.reduce((sum, [first, last = first]) => sum + (last - first) + 1, 0);
  return Math.max(Math.floor(least([bound, ...quotas.map(([quota, period]) => quota / period)])), 1);
}

function allowedMemory() {
  const [groups, isOld] = groupsFor("memory");
  const names = isOld ? ["memory.limit_in_bytes", "memory.soft_limit_in_bytes"] : ["memory.max", "memory.high"];
  return least([binding.aboutMachine("memory"), ...groups.flatMap(at => names.map(name => numbersIn(at + name)[0]))]);
}

let count, allowed, memory;

module.exports = {
  allowedCpus: () => (allowed ??= allowedCpus()),
  allowedMemory: () => (memory ??= allowedMemory()),
  hostCpuCount: () => (count ??= binding.countOfProcessors()),
  cpus: () => cpus(),
  listLater: binding.listLater,
  homedir: () => homedir(),
  freemem() {
    return binding.aboutMachine("free");
  },
  getPriority(pid = 0) {
    int32(pid, "pid");
    return aboutPriority("uv_os_getpriority", () => 20 - binding.sys_getpriority(0, pid));
  },
  hostname() {
    return binding.aboutKernel(1);
  },
  loadavg() {
    return binding.aboutMachine("load");
  },
  networkInterfaces() {
    return binding.networkInterfaces();
  },
  release() {
    return binding.aboutKernel(2);
  },
  setPriority(pid, priority) {
    if (priority === undefined) [pid, priority] = [0, pid];
    int32(pid, "pid");
    int32(priority, "priority", -20, 19);
    aboutPriority("uv_os_setpriority", () => binding.sys_setpriority(0, pid, priority));
  },
  totalmem() {
    return binding.aboutMachine("memory");
  },
  uptime() {
    return binding.aboutMachine("uptime");
  },
  userInfo(options) {
    if (typeof options === "object" && !Array.isArray(options)) binding.option(options, "encoding");
    const [USER = "unknown", SHELL = "unknown"] = ["USER", "SHELL"].map(binding.getenv);
    return { homedir: homedir(), username: USER, shell: SHELL, uid: binding.getuid(), gid: binding.getgid() };
  },
  version() {
    return binding.aboutKernel(3);
  },
};
