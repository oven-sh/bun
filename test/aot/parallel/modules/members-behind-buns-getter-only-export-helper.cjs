// The getters are configurable and have no setters: a store changes nothing, a definition does.
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
    });
};
var only_read = {};
__export(only_read, { add: () => add, count: () => count });
var changed = {};
__export(changed, { add: () => add, count: () => count });
let count = 1;
function add(a, b) {
  return a + b;
}
for (let i = 0; i < 4; i++) {
  count++;
  if (i === 1) changed.count = "stored";
  if (i === 2) Object.defineProperty(changed, "add", { value: (a, b) => a * b });
  if (i === 3) delete changed.count;
  console.log((0, only_read.add)(i, 5), only_read.count, { ...only_read }.count, changed.add(i, 5), changed.count);
}
