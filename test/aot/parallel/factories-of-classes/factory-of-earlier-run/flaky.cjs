const shared = (globalThis.shared ??= {});
const run = runs.length;
if (!shared.make) {
  shared.make = function (offset) {
    return class {
      value() {
        return run + offset;
      }
    };
  };
}
const A = shared.make(10);
const B = shared.make(20);
runs.push(() => [new A().value(), new B().value()]);
if (runs.length < 3) throw new Error("not yet");
module.exports = { A, B };
