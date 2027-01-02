// Intervals whose members the program changes, and the histogram that one fills.
const { monitorEventLoopDelay } = require("node:perf_hooks");

const showToEngine = x => new Function("/* bun:jsc */")(x);
const CASES = {
  endedByCallback(show = () => {}) {
    const changes = [
      timer => (timer._repeat = null),
      timer => ((timer._repeat = null), (timer._idleTimeout = -1)),
      timer => ((timer._repeat = null), timer.refresh()),
    ];
    const calls = changes.map(() => 0);
    changes.forEach((change, n) => {
      const timer = setInterval(() => ++calls[n] === 2 && change(timer), 1);
      show(timer);
    });
    process.on("exit", () => console.log(calls.join()));
  },
  endedByCallbackInEngine: () => CASES.endedByCallback(showToEngine),
  endedEarlyInEngine() {
    const timer = setInterval(() => console.log("called"), 1);
    showToEngine(timer);
    timer._repeat = null;
  },
  refreshedInEngine() {
    showToEngine();
    const starts = [];
    const timer = setInterval(() => {
      if (starts.push(timer.refresh()._idleStart) < 3) return;
      (console.log(starts[2] > starts[1]), clearInterval(timer));
    }, 10);
    showToEngine(timer);
  },
  async clonedHistogram() {
    const histogram = monitorEventLoopDelay({ resolution: 1 });
    async function sample() {
      histogram.enable();
      for (const { count } = histogram; histogram.count === count;) await Bun.sleep(2);
      histogram.disable();
    }
    await sample();
    const clone = structuredClone(histogram);
    const report = () => console.log(clone.count === histogram.count, clone.max > 0, "enable" in clone);
    report();
    (await sample(), report());
    (histogram.reset(), report());
    await sample();
    console.log(new Function("x", "/* bun:jsc */ return [x.enable(), x.disable(), x.reset()].join()")(histogram));
    report();
  },
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
