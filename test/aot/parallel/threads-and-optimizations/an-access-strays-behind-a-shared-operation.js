// Object.create() with a descriptor written out is built where the descriptor is defined, which is no shared operation. That optimization
// knows nothing of threads: only the ledger's rule for stray accesses keeps it from the shared prototype. The other prototype keeps it.
// Env: BUN_JSC_useJSThreads=1
// STATISTIC: ObjectCreateDescriptorsExpanded = 1
const key = Symbol("key");

function belowShared(prototype) {
  if (prototype.isFinal) return null;
  return Object.create(prototype, { [key]: { value: 1 } });
}

function belowOwn() {
  const prototype = { isFinal: false };
  if (prototype.isFinal) return null;
  return Object.create(prototype, { [key]: { value: 2 } });
}

const shared = { isFinal: false };
const first = new Thread(belowShared, shared);
const second = new Thread(belowOwn);
for (let i = 0; i < 100; i++) shared["name" + i] = i;
console.log(first.join()[key], second.join()[key]);
