// What a test has seen decides what it tries first, and nothing else.
const all = [true, false, 0, -0, 1, NaN, 0.5, "", "a", "a" + String(Math.PI), null, undefined, {}, [], () => {}, 0n, 1n, Symbol.iterator, new Boolean(false)];
const usual = [[true, false], [{}, null], ["", "x"], [0, 7], [0.5, NaN], [undefined, []], [1n, 0n]];
const tests = [
  v => (v ? 1 : 0), v => (v ? 1 : 0), v => (v ? 1 : 0), v => (v ? 1 : 0), v => (v ? 1 : 0), v => (v ? 1 : 0), v => (v ? 1 : 0),
  v => Number(!!v), v => Number(!!v), v => Number(!!v), v => Number(!!v), v => Number(!!v), v => Number(!!v), v => Number(!!v),
];
const rounds = Number(process.env.ROUNDS ?? 20000);
let sum = 0;
tests.forEach((test, k) => {
  for (let i = 0; i < rounds; i++) sum += test(usual[k % usual.length][i & 1]);
});
console.log(sum === 7 * rounds + 7 * rounds - 14 * (rounds >> 1) || rounds % 2 === 1);
for (const test of process.env.SKIPS ? [] : tests) console.log(all.map(test).join(""));
