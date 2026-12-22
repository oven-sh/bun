// A wrapper hands a module's body a function that stores what it is given under a name, in the module's exports and in another object, as UMD modules do.
function one(x) {
  return x + 1;
}
function two(x) {
  return x * 2;
}
function three(x) {
  return "three" + x;
}
const root = {};
const files = { exports: {} };
(function (factory) {
  factory(createExporter(root, createExporter(files.exports)));
  function createExporter(exports, previous) {
    if (exports !== root) Object.defineProperty(exports, "__esModule", { value: true });
    return function (id, value) {
      return (exports[id] = previous ? previous(id, value) : value);
    };
  }
})(function (exporter) {
  console.log(exporter("one", one) === one);
  exporter("two", two);
});
for (const exports of [files.exports, root])
  console.log(exports.one(1), exports.two(5), exports.three, exports.__esModule, Object.keys(exports));
