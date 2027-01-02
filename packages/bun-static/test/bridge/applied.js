// The engine keeps an array whose length changes between its uses.
function hold(list) {
  class Own extends Array {}
  const all = (...args) => args.join();
  const lists = [list, Own.of(7, 8), Array.prototype];
  return [
    () => lists.map(x => all.apply(null, x)).join("|"),
    () => lists.map(x => Reflect.apply(all, null, x)).join("|"),
    () => lists.map(x => Math.max.apply(null, x)).join("|"),
    () => lists.map(x => Reflect.construct(Array, x).length).join("|"),
  ];
}
console.log("run time");
const list = [1, 2];
for (const use of hold(list)) {
  list.push(3, 4);
  console.log(use());
  list.length = 2;
  console.log(use());
}
