export async function report(urls) {
  const c0 = process.cpuUsage(),
    t0 = performance.now(),
    n = +(await Bun.spawn(["taskset", "-c", process.env.LOAD_CPUS, process.env.LOAD, ...urls]).stdout.text()),
    c = process.cpuUsage(c0);
  console.log(
    JSON.stringify({
      n,
      busy: (c.user + c.system) / 1e3 / (performance.now() - t0),
      rss: process.resourceUsage().maxRSS / 1024,
    }),
  );
  process.exit();
}
