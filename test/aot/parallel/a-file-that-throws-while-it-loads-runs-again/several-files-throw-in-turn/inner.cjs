globalThis.log.push("inner");
let value = globalThis.attempt * 100;
const step = () => {
  value++;
};
step();
if (globalThis.attempt === 1) throw new Error("inner");
exports.value = () => value;
exports.step = step;
