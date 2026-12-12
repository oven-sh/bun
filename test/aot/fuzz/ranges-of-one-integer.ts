// One integer is tested against several small ranges in a row. Integers around each bound, beyond a byte and below zero
// must take the way that the tests give, whatever is done with the answer.
import type { Random } from "./random";
import { classOfUnits, programOf } from "./text-forms";

function scene(random: Random): string {
  const classes = [classOfUnits(random), classOfUnits(random)];
  const test = () => random.pick(classes).test("c");
  const statement = (): string =>
    random.pick<() => string>([
      () => `if (${test()}) sum += 3;`,
      () => `if (${test()}) sum ^= c; else sum = (sum * 3) | 0;`,
      () => `sum += ${test()} ? 1 : 0;`,
      () => `sum = ${test()} ? sum : sum - c;`,
      () => `part = ${test()} ? part : c / 4;`,
      () => `if (${test()}) return sum + 1;`,
      () => `if (!${test()}) return c - 48;`,
      () => `if (${test()} ${random.pick(["&&", "||", "===", "&& !"])} ${test()}) note(c);`,
      () => `if (at & 1 ${random.pick(["&&", "||"])} ${test()}) sum += 5;`,
      () => `if (${test()}) { ${statement()} } else { ${statement()} }`,
      () => `{ const is = ${test()}; if (is) sum++; note(is); }`,
      () => `for (let k = 0; k < 40 && ${test()}; k++) c = (c + 1) | 0; sum += c;`,
      () => `if (c ${random.pick([">= 0", "< 128", "> 127", "<= 255", "!== 95"])}) { ${statement()} }`,
      () => `try { if (${test()}) throw c; sum++; } catch (thrown) { sum -= thrown; }`,
      () => `view$[at] = 97; ${statement()}`,
    ])();
  const subject = random.pick([
    "n | 0",
    "n | 0",
    "view$[at]",
    "view$[at] | 0",
    "n >>> 0",
    "n & 0xffff",
    "(n << 24) >> 24",
    "(n | 0) - 1",
    "((n | 0) + 4294967296) | 0",
    "n",
    "String.fromCharCode(n, 1).charCodeAt(at & 0)",
  ]);
  return `const view$ = new ${random.pick(["Int8", "Uint8", "Int16", "Uint16", "Int32", "Uint32"])}Array(8);
function run$(n«number», at«number») {
  let c = ${subject}, sum = at | 0, part = 0.5;
  ${Array.from({ length: random.between(1, 3) }, statement).join("\n  ")}
  return sum + part;
}
function scene$() {
  for (const offset of [0, -256, 65536, 2 ** 31 - 128, -(2 ** 31), 2 ** 32])
    for (let n = -5; n < 262; n++) {
      view$[n & 7] = n + offset;
      note(run$(n + offset, n & 7));
    }
}`;
}

export function generate(random: Random, typed: boolean): string {
  return programOf(random, typed, random.between(4, 10), () => scene(random));
}
