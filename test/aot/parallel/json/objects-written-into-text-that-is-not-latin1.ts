// Objects of every kind of value, written by JSON.stringify() into text that isn't Latin-1.
let seed = 11;
function next(n: number): number {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return (seed >> 8) % n;
}
const numbers = [
  0,
  -0,
  1,
  -1,
  9,
  10,
  99,
  100,
  9999,
  10000,
  123456,
  99999999,
  100000000,
  2147483647,
  -2147483648,
  2147483648,
  4294967296,
  1e15,
  1e21,
  1e-7,
  0.1,
  -0.5,
  1.5,
  123.456,
  5e-324,
  1.7976931348623157e308,
  NaN,
  Infinity,
  -Infinity,
  9007199254740991,
];
const texts = [
  "",
  "a",
  "abc",
  "seven77",
  "eight888",
  "nine99999",
  "a name of sixteen",
  "x".repeat(15),
  "x".repeat(16),
  "x".repeat(17),
  "x".repeat(40),
  'quote "',
  "back\\slash",
  "line\nline",
  "\u0000\u0001\u001f",
  "café",
  "ÿ".repeat(9),
  "日本",
  "日".repeat(8),
  "日".repeat(17),
  "😀",
  "\ud83d",
  "\ude00 alone",
  "tab\t",
  "  ",
  "/",
  "\u007f",
  '日 "',
  "ten日 letters\n",
];
function value(depth: number): unknown {
  switch (next(depth > 2 ? 7 : 11)) {
    case 0:
      return numbers[next(numbers.length)];
    case 1:
      return next(100000) - 50000;
    case 2:
      return texts[next(texts.length)];
    case 3:
      return texts[next(texts.length)] + texts[next(texts.length)];
    case 4:
      return [true, false, null, undefined][next(4)];
    case 5:
      return next(1000000) / 7;
    case 6:
      return texts[next(texts.length)]!.slice(next(3));
    case 7:
      return [value(depth + 1), value(depth + 1)];
    case 8:
      return leaf(depth + 1);
    case 9:
      return node(depth + 1);
    default:
      return { toJSON: () => texts[next(texts.length)], a: 1 };
  }
}
interface Leaf {
  type: string;
  start: number;
  end: number;
  name: unknown;
  extra: unknown;
}
interface Node {
  type: string;
  a_property_with_a_long_name: unknown;
  'quoted " name': unknown;
  left: unknown;
  right: unknown;
  on: boolean;
  none: null;
  f?: () => void;
  seventeen_letters: number;
}
function leaf(depth: number): Leaf {
  return { type: "Identifier", start: next(5000), end: next(20000), name: value(depth), extra: null };
}
function node(depth: number): Node {
  const made: Node = {
    type: "Node",
    a_property_with_a_long_name: value(depth),
    'quoted " name': value(depth),
    left: value(depth),
    right: value(depth),
    on: next(2) === 0,
    none: null,
    seventeen_letters: numbers[next(numbers.length)]!,
  };
  if (next(3) === 0) made.f = () => {};
  return made;
}
function hash(text: string): number {
  let sum = 7;
  for (let i = 0; i < text.length; i++) sum = (Math.imul(sum, 31) + text.charCodeAt(i)) | 0;
  return sum;
}
let wrong = 0;
for (let round = 0; round < 300; round++) {
  const list: unknown[] = ["日"];
  for (let i = 0; i < 12; i++) list.push(next(2) ? leaf(0) : node(0));
  for (const gap of [undefined, 2, "\t", "日 ", "ten letters and more"]) {
    const kept = seed;
    const text = JSON.stringify(list, null, gap);
    seed = kept;
    const alone = JSON.stringify(list.slice(1), null, gap);
    console.log(round, hash(text), text.length, hash(alone), alone.length);
    try {
      JSON.parse(text);
    } catch {
      wrong++;
    }
  }
}
console.log("cannot be read again", wrong, JSON.stringify([leaf(0), "日", leaf(3)]));
// An object whose one text decides whether the result is Latin-1.
for (const text of [...texts, "日本語", "日本 café", "語".repeat(300)]) {
  const alone: Leaf = { type: "Identifier", start: 1, end: 2, name: text, extra: null };
  const wide = ("日" + text).slice(1);
  wide.charCodeAt(0);
  for (const gap of [undefined, 2, "日"]) {
    const all = [
      JSON.stringify({ name: text }, null, gap),
      JSON.stringify([alone, alone], null, gap),
      JSON.stringify({ type: "a", name: wide }, null, gap),
      JSON.stringify({ a: 1, b: { c: text, d: true } }, null, gap),
    ];
    for (const each of all)
      console.log(
        hash(each),
        each.length,
        gap === "日" || JSON.stringify(JSON.parse(each), null, gap) === each,
        each.slice(0, 60),
      );
  }
}
