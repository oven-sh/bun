// Intervals whose members the program changes.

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
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
