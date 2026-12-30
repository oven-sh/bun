// tiny module to shortcut getting access to this boolean without loading the entire node:cluster module
let child: $BunModules["internal/cluster/child"] | undefined;
// `process` keeps the messages and the disconnect request of the primary for the entry point of a worker that start-up set up.
let keepsChannelEventsForEntryPoint = false;

/** `aheadOfProgram`: the call of start-up, before the preloads and the entry point. */
function loadChild(aheadOfProgram?: boolean): $BunModules["internal/cluster/child"] {
  if (CAN_BE_CLUSTER_WORKER) {
    if (child === undefined) {
      child = require("internal/cluster/child");
      if (Bun.isMainThread && process.argv[1] && process.env.NODE_UNIQUE_ID) {
        child._setupWorker();
        // Make sure it's not accidentally inherited by child processes.
        delete process.env.NODE_UNIQUE_ID;
        keepsChannelEventsForEntryPoint = aheadOfProgram === true;
      }
    } else if (keepsChannelEventsForEntryPoint) {
      // A preload that asks can wait for what is kept, through `cluster.worker` or a server that closes on the request.
      keepsChannelEventsForEntryPoint = false;
      ($bindgen("node_cluster_binding.bind.ts", "releaseChannelEvents") as () => void)();
    }
    return child;
  }
  // An executable of a program that never names node:cluster holds nothing of a worker.
  throw $MODULE_NOT_FOUND(
    "Cannot load 'node:cluster': it isn't in this executable. Import it by name somewhere in your program to keep it. (bun compile differs from bun run here: https://bun.com/docs/compiler/compatibility)",
  );
}

export default {
  // Such an executable can only say that it is no worker. Without a channel nobody is there to be a worker of.
  isPrimary: CAN_BE_CLUSTER_WORKER
    ? !Object.prototype.hasOwnProperty.$call(process.env, "NODE_UNIQUE_ID")
    : !Object.prototype.hasOwnProperty.$call(process.env, "NODE_UNIQUE_ID") || !process.connected,
  loadChild,
};
