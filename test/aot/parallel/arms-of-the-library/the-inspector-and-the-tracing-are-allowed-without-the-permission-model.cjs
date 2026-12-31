const inspector = require("node:inspector");
const os = require("node:os");
const { Worker, isMainThread } = require("node:worker_threads");

const isDenied = deed => {
  try {
    deed();
    return false;
  } catch (error) {
    return error.code === "ERR_ACCESS_DENIED";
  }
};

if (isMainThread) {
  // The trace is written to the working directory when the process ends.
  process.chdir(os.tmpdir());
  console.log("open", isDenied(() => inspector.open("not a port")));
  console.log("connect", isDenied(() => new inspector.Session().connect()));
  const tracing = require("node:trace_events").createTracing({ categories: ["nobody"] });
  console.log("enable", isDenied(() => tracing.enable()), tracing.enabled);
  tracing.disable();
  new Worker(__filename);
} else {
  console.log("connectToMainThread", isDenied(() => new inspector.Session().connectToMainThread()));
}
