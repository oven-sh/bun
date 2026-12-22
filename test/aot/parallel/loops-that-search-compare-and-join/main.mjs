// What a loop indexes is a list, a text or another list of numbers. Where its elements are only compared or joined, the loop asks in front which it is.
const find = (values, sought) => {
  for (let i = 0; i < values.length; i++) if (values[i] === sought) return i;
  return -1;
};
const findLast = (values, sought) => {
  let i = values.length;
  while (i--) if (values[i] === sought) return i;
  return -1;
};
const areSame = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
const join = values => {
  let joined = "";
  for (let i = 0; i < values.length; i++) joined += values[i];
  return joined;
};
Object.assign(globalThis, { find, findLast, areSame, join });
const object = { toString: () => "object" };
const holes = [1, , 3];
const proxy = new Proxy([7, 8], { get: (target, key) => (key === "1" ? "got" : target[key]) });
const kinds = [
  [1, 2, 3, 2],
  [1.5, NaN, -0, 0],
  ["x", "yy", "x"],
  [object, null, undefined, object],
  holes,
  [],
  "xyzx",
  "",
  "\u{1F600}x",
  "wide €",
  new String("xyx"),
  new Uint8Array([1, 2, 3]),
  new Float64Array([1.5, NaN, -0]),
  new Float32Array([1.5, 2]),
  new Int16Array([-1, 2]),
  new Uint8ClampedArray([300, 2]),
  new BigInt64Array([1n, 2n]),
  { length: 3, 0: "x", 2: 2 },
  proxy,
  Object.freeze(["x", 1]),
  Buffer.from("xyx"),
];
const sought = [2, 1.5, NaN, 0, "x", "yy", "", "\ud83d", "€", object, null, undefined, 1n, "got", true];
for (const values of kinds) {
  console.log(
    sought.map(value => globalThis.find(values, value)).join(),
    "|",
    sought.map(value => globalThis.findLast(values, value)).join(),
    "|",
    globalThis.join(values),
  );
}
console.log(kinds.map(a => kinds.map(b => +globalThis.areSame(a, b)).join("")).join(" "));
console.log(
  globalThis.areSame(new Float64Array([1, 2.5]), new Float64Array([1, 2.5])),
  globalThis.areSame(new Float64Array([1, 2]), [1, 2]),
  globalThis.areSame("ab", ["a", "b"]),
  globalThis.areSame(new Float32Array([0.1]), [0.1]),
);
const growing = [1, 2];
Object.defineProperty(growing, 1, {
  get() {
    growing.push(9);
    return growing.length < 5 ? 0 : 2;
  },
});
console.log(globalThis.find(growing, 2), growing.length);
const shrinking = [
  1,
  {
    toString() {
      shrinking.length = 2;
      return "cut";
    },
  },
  3,
  4,
];
console.log(globalThis.join(shrinking));
for (const call of [
  () => globalThis.find(null, 1),
  () => globalThis.join([Symbol.iterator]),
  () => globalThis.findLast(undefined, 1),
]) {
  try {
    console.log(call());
  } catch (error) {
    console.log(error.name);
  }
}

// Texts made as the program runs: joined, cut out of others, with wide characters and halves of pairs.
const letter = String.fromCharCode(120 + (process.argv.length > 99 ? 1 : 0));
const joinedText = "ab" + letter + "yz" + letter;
const piece = ("<" + joinedText + joinedText + ">").slice(1, -1);
const widePiece = ("€" + joinedText + "\u{1F600}" + letter + "é").slice(1);
const narrowPieceOfWide = ("€" + joinedText).slice(1);
const halves = String.fromCharCode(0xd83d) + letter + String.fromCharCode(0xde00);
const texts = [
  joinedText,
  piece,
  widePiece,
  narrowPieceOfWide,
  halves,
  letter,
  (letter + "€").slice(0, 1),
  joinedText.split(""),
  [...widePiece],
  [letter, piece, joinedText, halves],
];
const soughtTexts = [
  "x",
  letter,
  (letter + "€").slice(0, 1),
  ("€" + letter).slice(1),
  widePiece.at(-2),
  piece.charAt(5),
  "é",
  "é€".slice(0, 1),
  "\ud83d",
  "\ude00",
  "\u{1F600}",
  halves[2],
  halves.slice(1, 2),
  "ab",
  joinedText,
  "ab" + letter + "yz" + letter,
  piece.slice(0, 6),
  narrowPieceOfWide,
  joinedText.slice(0, 0),
  new String(letter),
  "\0",
  "ă",
  "ÿ",
  "Ā",
  120,
  { toString: () => letter },
];
for (const values of texts) {
  console.log(
    soughtTexts.map(value => globalThis.find(values, value)).join(),
    "|",
    soughtTexts.map(value => globalThis.findLast(values, value)).join(),
    "|",
    globalThis.join(values).length,
  );
}
console.log(texts.map(a => texts.map(b => +globalThis.areSame(a, b)).join("")).join(" "));
const codes = [];
for (let code = 0; code < 0x10000; code += 251) codes.push(String.fromCharCode(code));
const allCodes = codes.join("");
console.log(
  codes.every((text, place) => globalThis.find(allCodes, text) === place),
  codes.every((text, place) => globalThis.findLast(allCodes, (text + "!").slice(0, 1)) === place),
  globalThis.join(allCodes) === allCodes,
  globalThis.areSame(allCodes, codes),
);
const strictlyNot = (text, sought) => {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== sought) count++;
    if (sought === text[i]) count += 100;
    if (text[i] == sought) count += 10000;
  }
  return count;
};
globalThis.strictlyNot = strictlyNot;
console.log(texts.map(values => soughtTexts.map(value => globalThis.strictlyNot(values, value)).join()).join(" "));
let matches = 0;
for (let round = 0; round < 2000; round++)
  matches +=
    globalThis.find(piece, soughtTexts[round % soughtTexts.length]) +
    globalThis.findLast(widePiece, soughtTexts[round % 7]);
console.log(matches);
