// What is called while the stack unwinds from its end
function wide(a, b, c, d, e, f, g, h) {
  const all = [a, b, c, d, e, f, g, h];
  let sum = 0;
  for (let i = 0; i < all.length; i++) sum += all[i];
  return sum;
}
const call = level => Reflect.apply(wide, null, [level, 1, 2, 3, 4, 5, 6, 7]);
let tries = 0, wrong = 0, done = 0;
function attempt(level) {
  try {
    if (call(level) !== level + 28) wrong++;
    done++;
  } catch {}
}
function down(level) {
  const kept = [level];
  try {
    return down(level + 1) + 1;
  } catch (error) {
    if (tries++ < 20000) attempt(level);
    throw error;
  }
}
const depthOf = () => {
  let depth = 0;
  const on = () => (depth++, on() + 1);
  try {
    on();
  } catch {}
  return depth;
};
const began = performance.now();
for (let round = 0; round < 4; round++) {
  tries = 0;
  try {
    down(0);
  } catch (error) {
    console.log(error instanceof RangeError, wrong, done > 1000);
  }
}
console.log(depthOf() > 5000, performance.now() - began < 20000);
