// Functions that are too large for one copy, with DOUGH_PIECE=40
const lines = (n, line) => Array.from({ length: n }, (_, i) => line(i)).join("\n");
const made = (parameters, body) => new Function(parameters, body);

const straight = made(
  "start, odd",
  `const all = [];
  ${lines(30, i => `let v${i} = { n: start + ${i} };`)}
  let sum = 0;
  ${lines(60, i => `all.push(v${(i * 7) % 30}.n + sum); sum = (sum + all[${i}]) % 1000003;` + (i === 40 ? "if (odd) v7 = { other: 1, n: 0.5 };" : ""))}
  return sum + ":" + all.length;`,
);
let last = "";
for (let i = 0; i < 40; i++) last = straight(i, false);
console.log(last, straight(1, true), straight("a", false), straight(2 ** 31, false));

const machine = made(
  "program, rounds",
  `let a = 1, b = 2, c = 3, pc = 0, log = "";
  while (rounds-- > 0) {
    switch (program[pc++ % program.length]) {
      ${lines(40, i => `case ${i}: a = (a * ${(i % 13) + 1} + b) % 65521; b = (b + c + ${i}) % 4093; if (a === ${i}) log += "${i},"; c = a ^ b; break;`)}
      default: log += "?";
    }
  }
  return [a, b, c, log].join();`,
);
const program = Array.from({ length: 1000 }, (_, i) => (i * 37) % 40);
for (let i = 0; i < 4; i++) last = machine(program, 3000);
console.log(last, machine([1, 39, 1000, "x", 20], 2000).length);

const guarded = made(
  "fail, at",
  `let steps = 0, seen = [], kept = { at };
  try {
    ${lines(50, i => `steps += ${i % 5}; if (at === ${i}) fail(steps); seen[${i % 7}] = steps;`)}
  } catch (e) {
    seen.push("caught " + e);
    ${lines(20, i => `steps += seen.length;`)}
  } finally {
    seen.push("finally " + kept.at);
  }
  ${lines(40, i => `steps = (steps * 3 + ${i}) % 9973; seen[${i % 7}] = steps;`)}
  return steps + " " + seen.join();`,
);
const thrower = n => {
  throw n;
};
for (let i = 0; i < 30; i++) last = guarded(thrower, i * 2);
console.log(last, guarded(thrower, -1), guarded(thrower, 49));

const deep = made(
  "self, n",
  `let x = [n], y = { n }, z = "z" + n;
  ${lines(30, i => `x[0] = (x[0] * 5 + ${i}) % 8191; y.n = (y.n + x[0]) % 127;`)}
  const inner = n > 0 ? self(self, n - 1) : new Error("bottom").stack.split("\\n").length;
  ${lines(30, i => `x[0] = (x[0] + y.n + ${i}) % 8191;`)}
  return z + x[0] + y.n + "," + inner + arguments.length;`,
);
for (let i = 0; i < 10; i++) last = deep(deep, 5);
console.log(last);

const captures = made(
  "n",
  `const all = [];
  ${lines(40, i => `{ let c = n + ${i}; all.push(() => c++); all[${i}](); }`)}
  let sum = 0;
  for (let i = 0; i < all.length; i++) sum += all[i]();
  return sum;`,
);
for (let i = 0; i < 10; i++) last = captures(i);
console.log(last);

const Generator = Object.getPrototypeOf(function* () {}).constructor;
const pauses = new Generator(
  "n",
  `let a = n, b = [n];
  for (let round = 0; round < 30; round++) {
    ${lines(60, i => `a = (a * 7 + ${i}) % 10007; b[0] += a;` + (i % 25 === 0 ? "a += yield a;" : ""))}
  }
  return b[0];`,
);
const running = pauses(3);
let step = running.next();
let count = 0;
while (!step.done) step = running.next(count++);
console.log(step.value, count);

const endless = made(
  "self, depth, most",
  `${lines(30, i => `let v${i} = { n: depth + ${i} };`)}
  const below = depth < most ? self(self, depth + 1, most) : 0;
  return below + ${lines(30, i => `v${i}.n - depth +`)} 1;`,
);
for (let i = 0; i < 60; i++) last = endless(endless, 0, 5);
try {
  endless(endless, 0, Infinity);
} catch (e) {
  console.log(last, e.name);
}
