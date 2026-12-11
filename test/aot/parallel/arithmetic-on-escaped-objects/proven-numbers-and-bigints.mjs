// Arithmetic on proven numbers needs no speculative body, and arithmetic on bigints would always leave it.
// STATISTIC: SpeculativeBodies = 0
// The compiler cannot tell which function this is, so what it is handed escapes.
const unseen = name => Reflect[process.argv[9] ?? name];
function cross(first, second) {
  return first.x * second.y - first.y * second.x;
}
function multiply(first, second) {
  return first * second * second + 3n;
}
function multiplyModulo(first, second, modulus) {
  return (first * second * second) % modulus;
}
for (let i = 0; i < 3; i++) {
  const big = unseen("get")(globalThis, "BigInt")(i + 1000);
  console.log(cross({ x: i, y: 0.5 }, { x: 1.5, y: i }), unseen("apply")(multiply, null, [big, big]));
  console.log(unseen("apply")(multiplyModulo, null, [big, big, big + big + big]));
}
