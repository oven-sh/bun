// For the sampling builds of this branch alone: the reading that the runner would take, taken the way it would.
import { spawnSync } from "node:child_process";
import { pageTurnArguments, parseMachineReading } from "./ci-slow-machine.ts";

const started = Date.now();
const { status, stdout, stderr } = spawnSync("pwsh", pageTurnArguments, { encoding: "utf8" });
const reading = parseMachineReading(stdout ?? "");
console.log(
  reading
    ? `${reading.microsecondsPerPageTurn} microseconds per page turn, host ${reading.host}, in ${Date.now() - started} ms`
    : `no reading: exit ${status}, ${JSON.stringify(stdout)}, ${JSON.stringify((stderr ?? "").slice(0, 400))}`,
);
