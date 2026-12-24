// A built-in module exports what it has at its first import.
for (const [module, load] of [
  [require("node:fs"), () => import("node:fs")],
  [require("node:os"), () => import("node:os")],
  [require("node:events"), () => import("node:events")],
]) {
  let reads = 0;
  module.added = 5;
  Object.defineProperty(module, "counted", { enumerable: true, configurable: true, get: () => ++reads });
  const namespace = await load();
  module.added = 6;
  console.log(reads, namespace.added, namespace.counted, reads, Object.keys(namespace).length);
}

import.meta.require = () => "replaced";
console.log(import.meta.require("node:os"));
