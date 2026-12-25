// Loops read the code units of short and long slices, beside views and other texts. Meanwhile the slice or its base becomes
// a name or a key, changes its width, or loses its last other reference.
import type { Random } from "./random";
import { programOf, someLength } from "./text-forms";

function scene(random: Random): string {
  const text = () => random.pick(["s", "s", "s", "t"]);
  const at = () => random.pick(["i", "i", "i", "i", "i + 1", "i - 1", "s.length - 1 - i", "i >> 1", "0"]);
  const unit = () => `${text()}.charCodeAt(${at()})`;
  const other = () =>
    random.pick([
      `note(${text()});`,
      `note(s ${random.pick(["===", "<"])} t);`,
      `note(s.${random.pick(["startsWith", "endsWith", "indexOf", "lastIndexOf"])}("${random.pick(["e", "ab", "ee"])}"));`,
      `note(s.slice(1, 5) === "abab");`,
      `note(s.slice(2));`,
      `switch (s) { case "a": case "ab": case "aba": case "abab": sum++; }`,
      `note(keys.has(s));`,
      `note(/b+$/.test(s));`,
      `sum += s.length;`,
      `disturb(${text()});`,
    ]);
  const work = (): string =>
    random.weighted<() => string>([
      [5, () => `sum = Math.imul(sum, 33) ^ ${unit()};`],
      [2, () => `sum += ${unit()} | 0;`],
      [2, () => `view$[i] = ${unit()};`],
      [
        2,
        () =>
          `view$[i + 1] = least = Math.min(view$[i] + 1, view$[i + 1] + 1, least + (${unit()} === ${unit()} ? 0 : 1));`,
      ],
      [1, () => `list$[i] = ${unit()} | 0;`],
      [1, () => `if (${unit()} === 99) ${random.pick(["break", "return sum + i"])};`],
      [1, () => `if (${text()}[${at()}] === ${random.pick(['"a"', "t[i]"])}) sum++;`],
      [1, () => `out += ${random.pick([`s[${at()}]`, `s.charAt(${at()})`, `String.fromCharCode(${unit()})`])};`],
      [1, () => `sum ^= s.codePointAt(${at()});`],
      [3, () => `if (i === n) disturb(${random.pick([text(), '""'])});`],
      [1, () => `if (i === n) { ${other()} }`],
      [1, () => `if (n & 1) { ${work()} }`],
      [1, () => `for (let j = 0; j < t.length && j < 50; j++) sum = (sum + (t.charCodeAt(j) ^ s.charCodeAt(i))) | 0;`],
      [1, () => `try { if (${unit()} === 99) throw i; } catch { sum += s.length; ${other()} }`],
    ])();
  const isGenerator = random.chance(0.1);
  const loop = (): string => {
    const head = random.weighted([
      [6, "let i = 0; i < s.length; i++"],
      [1, "let i = s.length - 1; i >= 0; i--"],
      [1, "let i = 0, end = Math.min(s.length, t.length); i < end; i++"],
      [1, "let i = n; i <= s.length; i += 2"],
      [1, "let i = 0; i < n; i++"],
      [1, "let i = 0; i < 4; i++"],
    ]);
    const first = random.chance(0.7) ? "sum = (sum * 3) ^ s.charCodeAt(i);" : "";
    const inner = `for (${head}) { ${first} ${Array.from({ length: random.between(1, 3) }, work).join(" ")} ${isGenerator ? "if (i === n) yield sum;" : ""} }`;
    return random.weighted([
      [7, inner],
      [1, `for (let k = 0; k < 3; k++) { ${inner} ${other()} }`],
      [1, `for (let k = 0; k < 4 && s; k++) { ${inner} s = s.slice(n); }`],
      [1, `for (let k = 0; k < 3; k++) { let s = t.substring(k, n + k * 20); ${inner} }`],
      [1, `for (let k = 0; k < 2; k++) { ${inner} [s, t] = [t, s]; }`],
    ]);
  };
  const made = () =>
    `${random.chance(0.15) ? "likeText" : ""}(formOf(textOf(draw(5) ? ${someLength(50)} : ${someLength(Infinity)}, [97, 98], [99])))`;
  const call = `run$(${made()}, ${made()}, draw(12) | 0)`;
  return `const view$ = new ${random.pick(["Uint8", "Uint16", "Int32"])}Array(${random.pick([48, 320])}), list$«number[]» = new Array(320).fill(0);
function${isGenerator ? "*" : ""} run$(s«string», t«string», n«number») {
  let sum = 0, least = 0, out = "";
  ${Array.from({ length: random.between(1, 2) }, () => `${loop()}\n  ${random.chance(0.4) ? other() : ""}`).join("\n  ")}
  return [sum, least, out];
}
function scene$() {
  for (let turn = 0; turn < 100; turn++) {
    try { ${isGenerator ? `for (const sum of (function* () { note(yield* ${call}); })()) { note(sum); disturb(""); }` : `note(${call});`} } catch (error) { note(error.name); }
    note(view$ + list$);
  }
}`;
}

export function generate(random: Random, typed: boolean): string {
  return programOf(random, typed, random.between(3, 8), () => scene(random));
}
