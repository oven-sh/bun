// Whatever takes linear time is done without the engine, at any size.

import { below, digest, rounds, textOf } from "./common.js";

function number(words) {
  const pieces = [
    ["ffffffffffffffff"],
    ["0000000000000000"],
    ["ffffffffffffffff", "0000000000000000", "8000000000000000", "0123456789abcdef"],
  ];
  const top = textOf(["1", "7fffffffffffffff", "8000000000000000", "ffffffffffffffff", "5a3"], 1);
  const x = BigInt("0x" + top + textOf(pieces[Math.min(below(5), 2)], words - 1));
  return below(2) ? -x : x;
}
const near = sizes => sizes[below(sizes.length)] + below(3);
const show = (...list) => console.log(list.map(x => digest(x.toString(16))).join());
for (let n = 0; n < 20 * rounds(); n++) {
  const size = near([8190, 8192, 12287, 20000]);
  const [a, b, small, middle] = [size, size - 100 + below(200), near([1, 1, 63, 500]), near([40, 1023, 2045])].map(
    number,
  );
  const bits = 64 * near([1, 4095, size - 1, 30000]) + below(3) - 1;
  show(a + b, a - b, a - a, small - a, a & b, small & a, a | small, a ^ b, -a, ~a, a * 0n, a ** 1n, a ** 0n);
  show(a * small, middle * a, a / small, a % small, a / b, a % b, small / a, small % a);
  show(
    a << BigInt(bits),
    a >> BigInt(bits),
    small >> BigInt(-bits),
    0n << BigInt(bits),
    (1n << BigInt(below(4))) ** BigInt(bits),
  );
  show(BigInt.asIntN(bits, a), BigInt.asUintN(bits, a), BigInt.asIntN(bits, small), BigInt.asUintN(bits, small));
  const radix = 2 << below(5);
  console.log(digest(a.toString(radix)), digest(small.toString(radix)), a + 1n - a === 1n, (a * small) / small === a);
}
