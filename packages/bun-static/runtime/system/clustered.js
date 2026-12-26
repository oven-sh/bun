// In a worker, node:cluster is another module than the primary's, whose members the build has seen.
// Spelled: cluster

/** Loading the engine's module connects the worker. */
function join(isAtStart) {
  $prelude.hooks.loading = undefined;
  const cluster = require("node:cluster");
  $prelude.expectHandles();
  if ($sys.startupVariable("NODE_UNIQUE_ID") === undefined && (isAtStart || !("NODE_UNIQUE_ID" in process.env)))
    return void delete cluster.worker;
  const keys = [...$prelude.engine("call", Object.keys, undefined, cluster)];
  for (const key of Object.keys(cluster)) if (!keys.includes(key)) delete cluster[key];
  const { worker: value } = cluster;
  if (value)
    Object.defineProperty(cluster, "worker", {
      __proto__: null,
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  for (const key of keys) if (!Object.hasOwn(cluster, key)) cluster[key] = $prelude.engine("get", cluster, key);
  $prelude.renewExports(cluster, "cluster");
  // Its children are no workers.
  if (value) delete process.env.NODE_UNIQUE_ID;
}
if ($prelude.isImported("cluster")) join(true);
else $prelude.hooks.loading = name => void ((name === "cluster" || name === "node:cluster") && join());
