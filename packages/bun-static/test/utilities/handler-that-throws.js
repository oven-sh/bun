import { checkpoint, log } from "../system/common.js";

const fail = () => {
  throw new Error("failed");
};
if (process.env.IS_CHILD) {
  process.once("uncaughtException", fail).on("event", fail).emit("event");
  log("went on");
} else {
  const { stdout, exitCode } = Bun.spawnSync([process.execPath, process.argv[1]], {
    env: { ...process.env, IS_CHILD: "1" },
  });
  log(`${stdout}`, exitCode);
}
checkpoint();
