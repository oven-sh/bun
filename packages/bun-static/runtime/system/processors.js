// os.cpus(), as cpus_impl_linux in src/runtime/node/node_os.rs.

const MILLISECONDS_PER_TICK = 10;

/** Undefined if the files are not as usual. */
function readProcessors() {
  const cpus = [];
  for (const line of $prelude.readText("/proc/stat")?.split("\n").slice(1) ?? []) {
    if (!line.startsWith("cpu")) break;
    const [, user, nice, sys, idle, , irq] = line.split(/\s+/).map(ticks => ticks * MILLISECONDS_PER_TICK);
    if (Number.isNaN(user + nice + sys + idle + irq)) return;
    const frequency = $prelude.readText(`/sys/devices/system/cpu/cpu${cpus.length}/cpufreq/scaling_cur_freq`);
    cpus.push({ times: { user, nice, sys, idle, irq }, model: "unknown", speed: Math.floor(frequency / 1000) || 0 });
  }
  let [cpu] = cpus;
  for (const line of $prelude.readText("/proc/cpuinfo")?.split("\n") ?? []) {
    if (line.startsWith("processor\t: ")) cpu = cpus[+line.slice("processor\t: ".length)];
    if (!cpu) return;
    if (line.startsWith("model name\t: ")) cpu.model = line.slice("model name\t: ".length);
  }
  return cpus.length ? cpus : undefined;
}

module.exports = { readProcessors };
