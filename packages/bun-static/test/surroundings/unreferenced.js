// Prints how much input reaches readers that do not keep the process alive. Each argument is a step.
const { stdin } = process;
const seen = { bytes: 0, end: false };
let reader;
const steps = {
  wait: () => new Promise(setImmediate),
  sleep: () => Bun.sleep(20),
  lock: () => void (reader ??= Bun.stdin.stream().getReader()),
  read() {
    steps.lock();
    reader.read().then(({ value, done }) => (done ? (seen.end = true) : ((seen.bytes += value.length), steps.read())));
  },
  first: () => new Promise(resolve => stdin.once("data", resolve)),
};
process.on("exit", () => console.log(seen.bytes, seen.end));
// A top-level await would wait for the input.
(async () => {
  for (const step of process.argv.slice(2)) step in steps ? await steps[step]() : stdin[step]();
})();
