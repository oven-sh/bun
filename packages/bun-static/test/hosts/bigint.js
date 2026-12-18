import { below, pick, report, text } from "./random.js";
const some = () =>
  pick(1n, -1n) *
  BigInt(
    `0x0${text(pick(2, 4, 12), "ffffffff", "00000000", "80000000", "7fffffffffffffff", "1", below(1e7).toString(16))}`,
  );
for (let round = 0; round < 1500; round++) {
  const [a, b, small] = [some(), some(), below(200)];
  const x = pick(Number(a), 0.5, -1.5, NaN, Infinity, -Infinity, 0, true, null, undefined, "12");
  const view = new DataView(new ArrayBuffer(9));
  [
    () => [a + b, a - b, a * b, a & b, a | b, a ^ b, -a, ~a, !a],
    () => [a / b, a % b],
    () => [a << BigInt(small - 70), a >> BigInt(small - 70), a ** BigInt(small % 7)],
    () => [a < b, a <= b, a > x, x >= a, a == x, a === a + b - b, new Set([a, b, a + 0n]).size],
    () => [BigInt.asIntN(small, a), BigInt.asUintN(small, a), BigInt.asIntN(64, a), BigInt.asUintN(64, a)],
    () => [Number(a), BigInt(Number(a)), a.toString(2 + (small % 35)), BigInt(`${a}`)],
    () => [BigInt(text(4, "0x", "0b", "0o", "-", "1", "9", "f", " "))],
    () => (view.setBigInt64(1, a, small & 1), [view.getBigInt64(1), view.getBigUint64(1, true)]),
    () => [round % 300 ? a : ((a << 600000n) * 3n) >> 600000n],
  ].forEach((f, n) => report([n, `${a} ${b}`], () => f().join()));
}
