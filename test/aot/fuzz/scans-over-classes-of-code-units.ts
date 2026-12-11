// A loop steps over the code units of one class, by itself or in a small function that another loop calls. It must stop
// at the first other unit and at each of its bounds, in texts of every form and in values that only look like texts.
import type { Random } from "./random";
import { classOfUnits, programOf } from "./text-forms";

function scene(random: Random): string {
  const units = classOfUnits(random);
  const other = classOfUnits(random);
  const test = (unit: string) => (random.chance(0.5) ? `is$(${unit})` : units.test(unit));
  const bound = () =>
    random.weighted([
      [8, "i < s.length"],
      [4, "i < end"],
      [2, "end > i"],
      [2, "i < end && i < s.length"],
      [1, "i < t.length"],
      [1, "i >= 0 && i < end"],
      [1, "i <= end"],
      [1, "i < s.length - 1"],
      [1, "i + 1 < s.length"],
      [1, "i < 40"],
      [1, "i >>> 0 < s.length"],
    ]);
  const step = () =>
    random.chance(0.9) ? random.pick(["i++", "++i", "i += 1"]) : random.pick(["i = (i + 1) | 0", "i += 2"]);
  const read = "const c = s.charCodeAt(i);";
  const scan = (): string =>
    random.weighted<() => string>([
      [8, () => `while (${bound()} && is$(s.charCodeAt(i))) ${step()};`],
      [6, () => `for (; ${bound()}; ${step()}) { ${read} if (!${test("c")}) break; }`],
      [2, () => `for (;;) { ${read} if (c >= 0 && ${test("c")}) ${step()}; else break; }`],
      [2, () => `do ${step()}; while (${bound()} && is$(s.charCodeAt(i)));`],
      [
        2,
        () =>
          `while (${bound()}) { ${read} if (${test("c")}) { ${step()}; continue; } if (${other.test("c")}) break; i += 2; }`,
      ],
      [2, () => `while (${bound()}) { ${read} if (${test("c")}) ${step()}; else if (i < end) ${step()}; else break; }`],
      [2, () => `for (; ${bound()}; ${step()}) { ${read} if (!${test("c")}) { note(i); disturb(s); } }`],
      [2, () => `for (; ${bound()}; ${step()}) { ${read} if (!${test("c")}) seen$[i & 7]++; }`],
      [1, () => `for (; ${bound()}; ${step()}) if (i ${random.pick(["<", ">="])} end && !is$(s.charCodeAt(i))) break;`],
      [1, () => `while (${bound()} && is$(s.charCodeAt(i)) && is$(t.charCodeAt(i))) ${step()};`],
      [1, () => `while (${bound()} && is$(s.charCodeAt(i++)));`],
      [1, () => `for (; ${bound()}; ${step()}) { const c = s[i]; if (c === "_" || c < "0") break; }`],
      [1, () => `try { ${scan()} } finally { seen$[0]++; }`],
    ])();
  const parameters = "s«string», i«number», end«number», t«string»";
  const skip = () => (random.chance(0.6) ? "i = skip$(s, i, end, t);" : scan());
  const use = random.pick([
    "note(i);",
    "sum = (sum * 3 + i) | 0;",
    "if (i > start) note(s.slice(start, i));",
    "sum += i - start; disturb(s);",
  ]);
  const tokens = `while (i < s.length) { const start = i; ${skip()} ${use} i++; ${random.chance(0.3) ? skip() : ""} }`;
  const isGenerator = random.chance(0.08);
  const body = isGenerator
    ? `while (i < s.length) { ${skip()} yield i++; disturb(s); }`
    : random.weighted([
        [3, skip()],
        [6, tokens],
        [2, `for (let k = 0; k < 20; k++) { i = k; ${skip()} sum += i; }`],
        [1, `if (s !== undefined) { ${tokens} }`],
        [
          4,
          `for (const each of [s, undefined, t]) { let s = hide(each); if (${random.pick(["!s", "s === undefined"])}) continue; let i = 0; ${tokens} }`,
        ],
      ]);
  const start = random.pick([
    "draw(4)",
    "draw(4) & 3",
    "(draw(24) - 3) | 0",
    "draw(9) ? draw(5) : [0.5, -0, -20, 2 ** 31 - 2, 2 ** 32][draw(5)]",
  ]);
  const end = random.pick([
    "text.length",
    "draw(text.length + 1) | 0",
    "(draw(text.length + 40) - 5) | 0",
    "draw(text.length * 2 + 1) / 2",
  ]);
  const call = `run$(${random.chance(0.3) ? "likeText" : ""}(formOf(text)), ${start}, ${end}, formOf(text.slice(draw(9)) + filled(draw(30), "e")))`;
  const helper = scan();
  const mayWrap = (helper + body).includes("(i + 1) | 0");
  return `const seen$ = new Int32Array(8);
function is$(c«number») { return ${units.test("c")}; }
function skip$(${parameters})«number» {
  ${helper}
  return i;
}
function${isGenerator ? "*" : ""} run$(${parameters}) {
  let sum = 0;
  ${mayWrap ? "if (i > 400) i = 400;" : ""}
  ${body}
  return sum + i;
}
function scene$() {
  for (let turn = 0; turn < 120; turn++) {
    const text = textOf(lengths[turn % lengths.length], [${units.members}], [${units.edges}]);
    try { note(${isGenerator ? `[...${call}]` : call}); } catch (error) { note(error.name); }
  }
  note(seen$);
}`;
}

export function generate(random: Random, typed: boolean): string {
  return programOf(random, typed, random.between(3, 8), () => scene(random));
}
