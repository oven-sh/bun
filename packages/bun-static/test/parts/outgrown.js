// Inlined code that expects a wide object or a closure, and gets an object in the frame or a string.
const KEYS = [..."abcdefghijkl"];
function last(o) {
  return o.l;
}
function grown(n, count) {
  const o = {};
  for (let k = 0; k < count; k++) o[KEYS[k]] = n;
  return last(o) ?? 0;
}
function call(f) {
  try {
    return f();
  } catch {
    return 1;
  }
}
const constant = n => () => n;
function text(n) {
  return n < 0 ? call("text") : call(constant(n));
}
// Its "this" is in a cell.
let count = 0;
const note = (globalThis.note = n => (count += n));
class Late extends Array {
  constructor(n) {
    (() => super(n, n))();
    note(1);
  }
}
function late(n) {
  return new Late(n)[0];
}
setTimeout(() => {
  const wide = JSON.parse(JSON.stringify(Array(51).fill(Object.fromEntries(KEYS.map((key, n) => [key, n])))));
  const grows = process.argv.length > 2;
  let sum = 0;
  for (let n = 0; n < 3e5; n++) {
    for (let k = 1; k <= 50; k++) sum += last(wide[k]);
    if (grows || n % 20 === 0) sum += grown(n, grows ? 1 + (n % 12) : 2) + text(n % 999 ? n : -1);
    sum += late(n);
  }
  console.log(sum);
});
export {};
