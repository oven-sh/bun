const { spawn } = require("child_process");

if (!process.env.WITHOUT_WAITER_THREAD) {
  if (!process.env.BUN_GARBAGE_COLLECTOR_LEVEL || !process.env.BUN_FEATURE_FLAG_FORCE_WAITER_THREAD) {
    throw new Error("This test must be run with BUN_GARBAGE_COLLECTOR_LEVEL and BUN_FEATURE_FLAG_FORCE_WAITER_THREAD");
  }
}

// It ends with this process, which has the other end of its stdin.
spawn(process.argv0, ["-e", "await Bun.stdin.text()"]);

// Prints the share of the time with a running child that this process spent on a CPU.
const cpu = process.cpuUsage();
const start = performance.now();
setTimeout(() => {
  const { user, system } = process.cpuUsage(cpu);
  console.log((user + system) / 1000 / (performance.now() - start));
  process.exit(0);
}, 500);
