// The first few are taken from their owner. From then on it locks, so the others can keep its tag.
// Env: BUN_JSC_useJSThreads=1
// Flags: --aot-testing=ShareEverything
// COUNTER: operationAOTGetPropertyEnumerator <= 5000
const hide = value => new WeakRef([value]).deref()[process.argv.length ? 0 : "x"];
function make(index) {
  const node = { start: index };
  return node;
}
const nodes = hide(new Thread(() => Array.from({ length: 10_000 }, (_, index) => make(index))).join());
function lengthOfKeys(node) {
  let sum = 0;
  for (const key in node) sum += key.length;
  return sum;
}
console.log(nodes.reduce((sum, node) => sum + lengthOfKeys(node), 0));
