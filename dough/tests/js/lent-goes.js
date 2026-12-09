// What a loop has worked on goes with the first collection that is asked for.
function fill(make) {
  let all = [];
  for (let i = 0; i < 20000; i++) all.push(make(i));
  const it = new WeakRef(all);
  all = null;
  Bun.gc(true);
  return it.deref() === undefined;
}
(function () {
  let all = [];
  for (let i = 0; i < 20000; i++) all.push(new Uint8Array(1024).fill(1));
  const it = new WeakRef(all);
  all = null;
  const isGone = () => it.deref() === undefined;
  (() => all)();
  Bun.gc(true);
  console.log("in a function that runs once", isGone());
})();
console.log("in a function", fill(i => [i]));
(function () {
  let table = new Map();
  const size = () => table?.size;
  for (let i = 0; i < 50000; i++) table.set(i, [i]);
  const it = new WeakRef(table);
  table = null;
  Bun.gc(true);
  console.log("captured", it.deref() === undefined, size());
})();
