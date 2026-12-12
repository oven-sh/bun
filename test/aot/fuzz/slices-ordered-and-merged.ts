// Texts of every form that begin alike are compared, sorted in the default order, and merged from long lists that may hold
// other values, have holes or change meanwhile. Plain Bun has the same default sort, so use --reference for that.
import type { Random } from "./random";
import { programOf, someLength } from "./text-forms";

// The strings of a shorter list are not prefetched.
const longList = 16384;
const lengthOfRun = 1100;

function scene(random: Random): string {
  const kind = random.pick(["pairs", "sort", "merge", "merge"]);
  const relation = () => random.pick(kind === "merge" && random.chance(0.8) ? ["<", "<="] : ["<", "<=", ">", ">="]);
  const stranger = random.chance(0.65)
    ? ""
    : `if (!draw(20)) ${random.pick(["list.length++", "list.push(i)", "list.push(i + 0.5, undefined)", "list.push([text])", "list.push(hide(new String(text)))", "list.push({ toString() { disturb(text); return text; } })"])};`;
  const make = `function make$(count«number»)«string[]» {
  const list«string[]» = [], stem = textOf(300, [97, 98], [200])${random.chance(0.7) ? '.replace(/[^\\0-\\xff]/g, "c")' : ""};
  for (let i = 0; i < count; i++) {
    const length = ${someLength(random.pick([8, 47, Infinity]))}, at = draw(2) ? draw(length + 1) : Math.max(0, length - draw(3));
    const text = ${kind === "merge" ? `String(100 + ((i % ${lengthOfRun}) >> 3)) + ` : ""}stem.slice(0, at) + (draw(4) ? String.fromCharCode(oddUnits[draw(${random.pick(["oddBytes.length", "oddBytes.length", "oddUnits.length"])})]) : "") + stem.slice(at + 1, length);
    list.push(${kind === "merge" ? "i & 3 ? (text + 'e').slice(0, -1) : " : ""}${random.pick(["formOf(text)", "formOf(text)", "narrow(text + 'e').slice(0, -1)"])});
    ${stranger}
  }
  return list;
}`;
  if (kind === "pairs") {
    const use = () =>
      random.pick([
        `note(a ${relation()} b);`,
        `note(a ${relation()} b ? a : b);`,
        "note(a < b ? -1 : a > b ? 1 : 0);",
        `if (a ${relation()} b && b ${relation()} best) best = b;`,
        `note(hide(a) ${relation()} hide(b));`,
        `note(a ${relation()} "abab" === "ab\\xff" ${relation()} b);`,
        `note(b ${relation()} b);`,
      ]);
    return `${make}
function run$(list«string[]») {
  let best = "ab";
  for (const a of list) for (const b of list) { ${use()} ${use()} }
  return best;
}
function scene$() { for (let turn = 0; turn < 20; turn++) note(run$(make$(10))); }`;
  }
  if (kind === "sort") {
    const sort = random.pick([
      "sort()",
      "sort()",
      "toSorted()",
      "sort((a, b) => (`${a}` < `${b}` ? -1 : `${a}` > `${b}` ? 1 : 0))",
    ]);
    return `${make.replace("disturb(text); ", "")}
function scene$() { for (const count of [13, 14, 15, 60, ${random.chance(0.15) ? 33000 : 700}]) for (const each of make$(count).${sort}) note(each); }`;
  }
  const start = random.pick([0, longList - 500, longList, longList]);
  const isOneList = random.chance(0.4);
  const b = isOneList ? "a" : "b";
  const between = random.weighted([
    [8, ""],
    [1, "if (out.length === 700) a.length = i + draw(80);"],
    [1, `if (out.length % 300 === 9) ${b}.${random.pick(["shift()", "pop()", 'unshift("a")', 'push("b")'])};`],
    [1, "if (out.length === 500) a = a.slice();"],
    [1, "if (out.length % 100 === 0) disturb(a[i + 20]);"],
    [1, `if (out.length === 400) ${random.pick(["Object.freeze(a)", 'a[100000] = "c"', "a.fill(1.5)"])};`],
  ]);
  const isGenerator = random.chance(0.1);
  const pause = isGenerator ? "if ((i + j) % 64 === 0) yield i;" : "";
  const turn = random.pick([
    `${between} if (a[i] ${relation()} ${b}[j]) out.push(a[i++]); else out.push(${b}[j++]);`,
    `${between} out[out.length] = ${b}[j] ${relation()} a[i] ? ${b}[j++] : a[i++];`,
    `const x = a[i], y = ${b}[j]; ${between} if (x ${relation()} y) { out.push(x); i++; } else { out.push(y); j += 1; }`,
    `const x = a[i], y = ${b}[j]; ${between} if (x < y) i++; else if (x > y) j++; else { out.push(x); i++; j++; }`,
    `if (a[i] ${relation()} ${b}[j]) i++; else j++;`,
    `try { ${between} if (a[i] ${relation()} ${b}[j]) out.push(a[i++]); else j++; } catch { break; }`,
  ]);
  const list = (count: number) =>
    `${random.chance(0.3) ? "hide" : ""}(long$(${count})${random.chance(0.05) ? '.join("")' : ""})`;
  const call = `run$(${list(isOneList ? 2 : 1)}, ${list(isOneList ? 0 : 1)})`;
  return `${make}
function long$(runs«number»)«string[]» {
  return new Array(${start}).fill("a").concat(make$(runs * ${lengthOfRun}));
}
function${isGenerator ? "*" : ""} run$(a«string[]», b«string[]») {
  const out«string[]» = [], endOfA = ${start + lengthOfRun}, endOfB = Math.min(${b}.length + ${random.pick([0, 0, 5])}, endOfA + ${lengthOfRun});
  let i = ${start}, j = ${isOneList ? "endOfA" : start};
  while (i < endOfA && j < endOfB) { ${turn} ${pause} }
  note([i, j, out]);
}
function scene$() { try { ${isGenerator ? `note([...${call}])` : call}; } catch (error) { note(error.name); } }`;
}

export function generate(random: Random, typed: boolean): string {
  return programOf(random, typed, random.between(2, 5), () => scene(random));
}
