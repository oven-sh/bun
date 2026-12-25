// Loops up to the length of a string that read and write views beside their counter, and carry elements, sums and the least or greatest of
// them to the next turn, as an edit distance does. Texts are flat, wide, joined or cut. Views are too short, share their memory, hold the
// limits of their kind, or lose their memory in some turn. Lengths lie around the turns that are unrolled and those between two polls.
import type { Random } from "./random.ts";

const kinds = ["Int32Array", "Int32Array", "Int32Array", "Uint32Array", "Int16Array", "Uint16Array", "Int8Array", "Uint8Array"]; // prettier-ignore
const fills = ["j", "-j", "j % 7", "j & 1 ? 2147483647 : -2147483648", "2147483647", "-2147483648", "-1", "Math.imul(j, 0x9e3779b1)"]; // prettier-ignore
const limits = ["2147483647", "-2147483648", "4294967295", "4503599627370495", "9007199254740991", "-9007199254740991", "-0", "0.5"]; // prettier-ignore

function loop(random: Random, typed: boolean, name: string): string {
  const type = (text: string) => (typed ? `: ${text}` : "");
  const seldom = <T>(usual: T, unusual: T[], chance = 0.1) => (random.chance(chance) ? random.pick(unusual) : usual);
  const kind = random.pick(kinds);
  const otherKind = seldom(kind, [...kinds, "Float64Array", "Uint8ClampedArray"], 0.3);
  const start = seldom("0", ["1", "1", "2", "-1", "k"], 0.25);
  const place = () =>
    seldom(random.pick(["j", "j + 1", "j + 1", "j + 2"]), ["j - 1", "j + k", "j + 32767", "j + 32768", "(j + 3) - 2", "(j + 1) | 0", "j * 2"]); // prettier-ignore
  const element = () => `${seldom("row", ["other"], 0.25)}[${place()}]`;
  const constant = () => seldom(random.pick(["1", "1", "2", "3", "-1"]), limits);
  const unit = () =>
    seldom("text.charCodeAt(j)", ["text.charCodeAt(j + 1)", "text.codePointAt(j)", "word.charCodeAt(j)", "text[j]?.length"]); // prettier-ignore
  const term = () =>
    random.pick([
      () => "above",
      () => `above + ${constant()}`,
      () => `diagonal + (${unit()} === 97 + i ? 0 : ${constant()})`,
      () => `diagonal ${random.pick(["+", "-"])} ${unit()}`,
      () => `${unit()} - ${element()}`,
      element,
      () => random.pick(["j", "k", "diagonal", constant(), "above + diagonal"]),
    ])();
  const which = random.pick(["min", "max"]);
  const extremum = (...operands: string[]) => `Math.${seldom(which, ["min", "max"])}(${random.shuffled(operands)})`;
  const stepped = (value: string) =>
    seldom(`${value} ${seldom(which === "min" ? "+" : "-", ["+", "-"], 0.2)} ${constant()}`, [value, `1 + ${value}`, `1 - ${value}`, `(${value} + ${constant()}) | 0`, `(${value} - ${constant()}) >>> 0`, `(${value} + 2147483647) | 0`], 0.3); // prettier-ignore
  const carry = random.weighted([
    [6, () => `left = ${extremum(term(), stepped(extremum(term(), "left")))};`],
    [2, () => `left = ${extremum(term(), term(), stepped("left"))};`],
    [1, () => `left = ${extremum(stepped(extremum("left", term())), stepped(extremum("left", term())))};`],
    [1, () => `const inner = ${extremum(term(), "left")}; sum ^= inner; left = ${extremum(term(), stepped("inner"))};`],
    [1, () => `const inner = ${stepped(extremum(term(), "left"))}; if (inner < 0 || inner > 200) continue; left = ${extremum(term(), "inner")};`],
    [1, () => `left = ${unit()} & 1 ? ${term()} : ${stepped("left")};`],
    [1, () => `left = left + ${term()};`],
  ])(); // prettier-ignore
  const event = seldom("", [
    "if (j === 11) break;",
    "if (above === 3) continue;",
    "if (above === 5) j++;",
    "if (j === 9) text = word;",
    'if (j === 9) text += "ab";',
    "if (j === 9) row = other;",
    "if (j === 9) row.buffer.resize(16);",
    "if (j === 9 && row.length) row.buffer.transfer();",
    "if (j === 9) Bun.gc(true);",
    "if (j === 9) names[text] = 1;",
    "if (above === undefined) sum++;",
    "if (j === 21) throw left;",
  ], 0.25); // prettier-ignore
  const bound = seldom("j < text.length", ["j <= text.length", "j < text.length - 1", "text.length > j", "j < row.length", "j < word.length"], 0.2); // prettier-ignore
  const inner = `left = ${seldom(random.pick(["0", "i + 1"]), ["-1", "k", "row[0]", ...limits], 0.2)};
    diagonal = ${random.pick(["0", "row[0]", "i"])};
    for (let j = ${start}; ${bound}; ${seldom("j++", ["j += 2", "j += 3"])}) {
      const above = ${element()};
      ${event}
      ${carry}
      ${seldom(`${element()} = left;`, ["", `${element()} += left;`, `${element()} = diagonal;`], 0.35)}
      ${seldom("", ["sum += diagonal;", "sum = (sum + left) | 0;", "sum += left;"], 0.3)}
      diagonal = ${seldom("above", [element(), "left", "-above"], 0.2)};
    }`;
  const buffer = (kind: string, length: string) =>
    event.includes("resize")
      ? `new ${kind}(new ArrayBuffer(${length} * ${kind}.BYTES_PER_ELEMENT, { maxByteLength: 1 << 20 }))`
      : `new ${kind}(${length})`;
  const lengths = [0, ...random.sample([1, 2, 3, 4, 5, 7, 8, 9, 16, 17, 33, 47, 49, 130], 5), 2045 + random.below(12), 4100 + random.below(4)]; // prettier-ignore
  return `function ${name}(text${type("string")}, word${type("string")}, row${type(kind)}, other${type(otherKind)}, k${type("number")}) {
  let left = 0, diagonal = 0, sum = 0;
  ${random.chance(0.5) ? "for (let i = 0; i < word.length; i++) {" : "{ const i = k & 1;"}
    ${inner}
  }
  say(left), say(diagonal), say(sum);
}
for (const length of [${lengths}]) {
  for (let turn = 0; turn < 18; turn++) {
    const room = Math.max(0, length + [3, 2, 1, 0, -5, ${inner.includes("3276") ? 32770 : "length + 4"}][turn % 6]);
    const row = ${buffer(kind, "room")};
    const other = ${kind === otherKind && random.chance(0.3) ? "row.subarray(turn & 1)" : buffer(otherKind, "(room + 1)")};
    for (let j = 0; j < room; j++) row[j] = turn < 6 ? j % 11 : turn < 12 ? (${random.pick(fills)}) : (${random.pick(fills)});
    for (let j = 0; j < room; j += 2) other[j] = ${random.pick(fills)};
    try {
      ${name}(textOf(length, turn), textOf(2, 0), row, other, (turn % 4) - 1);
    } catch (thrown) {
      say(typeof thrown === "number" ? thrown : 1);
    }
    for (let j = 0; j < row.length; j++) hash = (Math.imul(hash, 31) + row[j]) | 0;
    for (let j = 0; j < other.length; j++) ${otherKind === "Float64Array" ? "say(other[j]);" : "hash = (Math.imul(hash, 31) + other[j]) | 0;"}
  }
  console.log("${name}", length, hash);
}
`;
}

export function generate(random: Random, typed: boolean): string {
  return `${typed ? "// @ts-nocheck\n" : ""}let hash = 0;
const names = {};
function say(value) {
  for (const letter of Object.is(value, -0) ? "-0" : "" + value) hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) | 0;
}
function textOf(length, turn) {
  const long = (turn % 5 < 3 ? "abcab" : "a\\u0101b\\ud83d\\ude00").repeat(length + 1);
  if (turn % 7 < 2) return long.slice(0, length).split("").join("");
  return turn % 7 < 5 ? long.slice(3, length + 3) : long.slice(0, length >> 1) + long.slice(length >> 1, length);
}
${Array.from({ length: random.between(2, 5) }, (_, index) => loop(random, typed, `loop${index}`)).join("")}export {};
`;
}
