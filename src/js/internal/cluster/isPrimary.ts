// tiny module to shortcut getting access to this boolean without loading the entire node:cluster module
let child: $BunModules["internal/cluster/child"] | undefined;

function loadChild(): $BunModules["internal/cluster/child"] {
  if (child !== undefined) return child;
  if (CAN_BE_CLUSTER_WORKER) {
    if (USES_THREADS)
      require("internal/threads").checkNotSpawned("In a cluster worker that has not loaded it yet, node:cluster");
    child = require("internal/cluster/child");
    if (Bun.isMainThread && process.argv[1] && process.env.NODE_UNIQUE_ID) {
      child._setupWorker();
      // Make sure it's not accidentally inherited by child processes.
      delete process.env.NODE_UNIQUE_ID;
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
