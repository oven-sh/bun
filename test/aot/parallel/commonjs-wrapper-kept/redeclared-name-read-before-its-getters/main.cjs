// Until `var exports = {}` has run, the variable holds what the wrapper hands in, which has none of the getters.
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all) __defProp(target, name, { get: all[name], enumerable: true, configurable: true });
};
var own = "own";
print();
var exports = {};
__export(exports, { id: () => own });
print();
function print() {
  console.log(exports.id, JSON.stringify({ ...exports }));
}
