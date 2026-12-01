// Ends in one of the ways a test job of the CI ends, with the sampler of scripts/ci-pressure.ts started.
// ci-pressure.test.ts runs it on Node.js, which is what runs scripts/runner.node.ts, and reads what it prints.
import { reportPressure, watchPressure } from "../../scripts/ci-pressure.ts";

const end = process.argv[2];

// As onExit() of the runner: the report, then the command that marks the step, then the exit.
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
  process.on(signal, () => {
    console.log(`received ${signal}`);
    reportPressure();
    console.log("marked the step");
    process.exit(3);
  });
}

if (end === "report-throws") {
  const log = console.log;
  console.log = (...lines: unknown[]) => {
    if (String(lines[0]).includes("pressure")) throw new Error("the log is closed");
    log(...lines);
  };
}

const untilASignal = () => new Promise<never>(() => void setInterval(() => {}, 60_000));

async function main(): Promise<void> {
  watchPressure(Date.now());
  if (end === "tests-through" || end === "report-throws") {
    reportPressure();
    console.log("End");
    process.exit(0);
  }
  if (end === "bail") process.exit(2);
  if (end === "error-out-of-main") throw new Error("nothing catches this");
  if (end === "error-in-a-timer") {
    setTimeout(() => {
      throw new Error("nothing catches this");
    });
  }
  if (end === "signal-after-the-report") reportPressure();
  console.log("ready");
  await untilASignal();
}

// At the top level, as in the runner: an error out of main() ends the process from here.
await main();
