// The wrapper is called with twelve operands.
const table = {
  add(a, b) {
    return this.base + a + b;
  },
  count() {
    return this.base + arguments.length;
  },
  join(...all) {
    return this.base + all.join();
  },
};
const names = JSON.parse('["add","count","join"]');
const holder = { base: 100 };
const wrap = fn =>
  function (...args) {
    return fn.apply(this, args);
  };
function run(turn) {
  let text = "";
  for (let i = 0; i < 3; i++) {
    const wrapped = wrap(table[names[i]]);
    text += ":" + wrapped.call(holder, turn, i, 3, 4, 5, 6, 7, 8, 9, 10, 11, "twelve");
  }
  return text;
}
globalThis.handed = [run];
for (let turn = 0; turn < 3; turn++) console.log(run(turn));
