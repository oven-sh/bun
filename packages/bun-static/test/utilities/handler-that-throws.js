import { checkpoint, log } from "../system/common.js";

const fail = () => {
  throw new Error("failed");
};
if (process.env.IS_CHILD === "signal") {
  process.on("SIGHUP", fail).kill(process.pid, "SIGHUP");
  setImmediate(log, "immediate");
} else if (process.env.IS_CHILD) {
  const handler = process.env.IS_CHILD === "nested" ? () => process.emit("event") : fail;
  process.once("uncaughtException", handler).on("event", fail).emit("event");
  log("went on");
} else
  for (const IS_CHILD of ["direct", "nested", "signal"]) {
    const env = { ...process.env, IS_CHILD };
    const { stdout, exitCode } = Bun.spawnSync([process.execPath, process.argv[1]], { env });
    log(`${stdout}`, exitCode);
  }
checkpoint();
