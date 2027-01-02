import { fresh, NUMBERS, ODD, table } from "./show.mjs";

const EDGES = [0n, 1n, 5n, 31n, 53n, 63n, 64n, 65n, 126n, 127n, 128n, 200n].flatMap(bits =>
  [-1n, 0n, 1n].flatMap(step => [(1n << bits) + step, step - (1n << bits)]),
);
const COUNTS = [0n, 1n, 7n, 62n, 63n, 64n, 65n, 126n, 127n, 128n, 129n, 5000n, -1n, -64n, -130n];
const SOME = [0n, -3n, 2n ** 53n, 2n ** 53n + 1n, -(2n ** 53n) - 1n, 2n ** 64n, 7n ** 3000n];

table("sums", (a, b) => [a + b, a - b, a * b, a & b, a | b, a ^ b], EDGES, EDGES);
table("quotients", (a, b) => [a / b, a % b], EDGES, EDGES);
const PRIMES = [2n ** 255n - 19n, 2n ** 256n - 2n ** 32n - 977n, 2n ** 127n - 1n, 2n ** 128n - 2n ** 64n + 1n];
const LARGE = [0n, 1n, 2n ** 64n, 3n ** 80n].flatMap(x => [...PRIMES, 2n ** 128n, 2n ** 256n].map(y => y - x));
table("rests", (p, a, b) => [(a * b) % p, (1n - a * b) % -p], [...PRIMES, PRIMES[3] - 1n], LARGE, LARGE);
table("shifts", (a, b) => [(a << b) % 10n ** 70n, a >> b], EDGES, COUNTS);
table("unary", a => [-a, ~a, a++, a, --a, --a], [...EDGES, ...SOME]);
table("order", (a, b) => [a < b, a <= b, a > b, a >= b, a === b, !(a - b)].map(Number).join(""), EDGES, EDGES);
table("mixed order", (a, b) => [a < b, a <= b, a > b, a >= b, b < a], SOME, [...NUMBERS, ...ODD]);
for (const f of [(a, b) => a + b, (a, b) => a - b, (a, b) => a & b, (a, b) => a >>> b, (a, b) => a ** b, a => +a])
  table("mixed", f, SOME.slice(0, 3), [1, ...ODD]);
const TEXTS = ["0", "007", "-1", "1n", "0x1f", "1e3", "\u0661", ...[19, 20, 38, 39].map(n => "9".repeat(n))];
table("BigInt", a => BigInt(a), [...NUMBERS, ...ODD.slice(0, -2), 2 ** 63, -(2 ** 63), 1e300, ...TEXTS.map(fresh)]);
table("new BigInt", a => new BigInt(a));
table("Number", a => Number(a), [...EDGES, ...SOME]);
const truncate = (a, bits) => [BigInt.asIntN(bits, a), BigInt.asUintN(bits, a)];
table("asIntN", truncate, EDGES, [0, 1, 2.5, 32, 63, 64, 65, 128, 300]);
table("odd asIntN", truncate, [-5n, 1, "3"], [-0.5, -1, 8, NaN, undefined, "3"]);
