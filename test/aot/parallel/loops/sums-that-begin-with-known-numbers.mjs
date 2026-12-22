// A bit operator takes a sum that begins with known numbers and goes on with values that nobody knows, or with none.
const held = JSON.parse("[1, 4294967295, -3, 0.5, 2147483648]");
function known(turns) {
  let sum = 0;
  for (let i = 0; i < turns; i++)
    sum = ((i + 1 + (i + 2) + (i + 3) + sum) | 0) ^ ((i + sum) << 1) ^ ((i + 4 + sum) >>> 3);
  return sum;
}
function mixed(turns, a, b) {
  let sum = 0;
  for (let i = 0; i < turns; i++) sum = (i + 1 + sum + held[i % 5] + a + b) >>> 0;
  return sum;
}
function late(turns, a, b, c, d) {
  let sum = 0;
  for (let i = 0; i < turns; i++) sum ^= (i + 7 + (i & 3) + a + b + c + d) | 0;
  return sum;
}
const out = [known(9), known(400)];
const odd = [0, 4294967295, -0.5, "7", undefined, null, true, { valueOf: () => 5 }, NaN];
for (const a of odd) {
  for (const b of odd) out.push(mixed(40, a, b), late(30, a, b, b, a), late(30, 1, a, 2, b));
}
try {
  out.push(mixed(5, 1n, 2));
} catch (error) {
  out.push(error.name);
}
console.log(out.join(" "));
