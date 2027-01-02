// What packages ask about the machine, mostly while they initialize.
// Spelled, without the system library: "(node:)?(os|module|perf_hooks)"|\b(gete[ug]id|getgroups|umask|cpuUsage|memoryUsage|execArgv|hardwareConcurrency)\b|console\.assert

const fact = which => () => nativeNumber(Native.processFact, which);
provide("process", {
  geteuid: fact(0),
  getegid: fact(1),
  "memoryUsage.rss": fact(2),
  getgroups: () => Array.from({ length: callNative(Native.processGroups) }, (_, n) => $c_native_take_number(n)),
  umask: function umask(mask) {
    if (mask !== undefined)
      return isUpTo(mask, 0o777) ? nativeNumber(Native.swapUmask, mask) : numberOnly(fallBack(umask, process, mask));
    const current = nativeNumber(Native.swapUmask, 0o077);
    return (callNative(Native.swapUmask, current), current);
  },
  cpuUsage: function cpuUsage(before = { user: 0, system: 0 }) {
    const [user, system] = [numberOnly(before?.user), numberOnly(before?.system)];
    if (!(user >= 0 && system >= 0 && user + system < 2 ** 53)) onBytes(cpuUsage, process, before);
    return { user: nativeNumber(Native.processUsage) - user, system: $c_native_take_number(1) - system };
  },
});
let options, processors;
addMembers("process", {
  get execArgv() {
    return (options ??=
      ($runtimeOnly(),
      process.env.BUN_OPTIONS ? arrayFrom(hostOnly(engine("get", process, "execArgv")), textOnly) : []));
  },
  set execArgv(list) {
    options = ($runtimeOnly(), list);
  },
});
const cores = fact(6);
addMembers("navigator", {
  get hardwareConcurrency() {
    return cores();
  },
});
provide("node:os", { availableParallelism: () => cores(), freemem: fact(5), totalmem: fact(8), uptime: fact(9) });
// Most programs only count them.
if (
  __spells(/\bcpus\d*\(/) &&
  !__spells(/\bcpus\d*\b(?!\(\)\??\.length)(?![,:]| })|\.cpus\b(?!\()|\bcpus: (?!cpus\d)[\w$]+(,|\s+})/)
)
  HOST["node:os.cpus"] = () => filled((processors ??= nativeNumber(Native.processFact, 7) | 0), 0);
HOST["console.assert"] = function assert(...args) {
  if (!args[0]) onBytes(assert, console, ...args);
};
addMembers("node:perf_hooks", {
  get performance() {
    return performance;
  },
});
const MODULE_NAMES = ` ${__data.modules} `;
HOST["node:module.isBuiltin"] = function isBuiltin(name) {
  return (
    typeof name === "string" &&
    !name.includes(" ") &&
    (MODULE_NAMES.includes(` ${name} `) || (name.includes(":") && !!onBytes(isBuiltin, undefined, name)))
  );
};
