// JSON.stringify writes the strings of an object as it writes each of them alone, whatever their length and wherever the first character to escape is.
export {};

type Message = { name: string; text: string; count: number };
type Conversation = { title: string; first: Message; list: Message[]; last: string };

const lengths: number[] = [0, 1, 2, 3, 4, 7, 8, 9, 15, 16, 17];
for (let length = 23; length <= 65; ++length) lengths.push(length);
for (let length = 191; length <= 257; ++length) lengths.push(length);
const longLengths = [511, 512, 513, 2700, 4095, 4096, 4097, 8189, 8190, 8191, 8192, 8193, 20000];

const bodies: [string, string][] = [
  ["ascii", "plain text, "],
  ["latin1", "café ÿ text "],
  ["wide", "中文 text "],
  ["emoji", "a\u{1f600}"],
  ["emoji-one-later", "\u{1f600}abc"],
];
const inserted: [string, string][] = [
  ["nothing", ""],
  ["quote", '"'],
  ["backslash", "\\"],
  ["newline", "\n"],
  ["nul", "\u0000"],
  ["unit-separator", "\u001f"],
  ["delete", "\u007f"],
  ["line-separator", " "],
  ["quote-in-the-low-byte", "Ģ"],
  ["backslash-in-the-low-byte", "Ŝ"],
  ["newline-in-the-low-byte", "∊"],
  ["wide", "…"],
  ["lead", "\ud83d"],
  ["trail", "\ude00"],
  ["pair", "\u{1f600}"],
];

// The fast way is for strings that are flat: looking a string up in a set makes it so.
const strings = new Set<string>(["a string"]);
function flat(text: string): string {
  strings.has(text);
  return text;
}

function textOf(body: string, length: number, character: string, position: number): string {
  const text = body.repeat(Math.ceil(length / body.length)).slice(0, length);
  return flat(text.slice(0, position) + character + text.slice(position + character.length));
}

let count = 0;
let wrong = 0;
function check(what: string, actual: string, expected: string) {
  ++count;
  if (actual === expected) return;
  if (++wrong <= 10) {
    let at = 0;
    while (actual[at] === expected[at] && at < actual.length) ++at;
    console.log(
      "wrong:",
      what,
      "at",
      at,
      JSON.stringify(actual.slice(at, at + 20)),
      "for",
      JSON.stringify(expected.slice(at, at + 20)),
    );
  }
}

function checkObjects(what: string, text: string) {
  const quoted = JSON.stringify(text);
  if (JSON.parse(quoted) !== text) console.log("not read back:", what);
  // With names that are Latin-1 and not, so that the text before this string is.
  for (const name of ["name", "…"]) {
    const message: Message = { name, text, count: 1 };
    check(what, JSON.stringify(message), `{"name":"${name}","text":${quoted},"count":1}`);
  }
  check(
    what + " between others",
    JSON.stringify({ text, again: text, last: "…" }),
    `{"text":${quoted},"again":${quoted},"last":"…"}`,
  );
}

for (const [bodyName, body] of bodies) {
  for (const [insertedName, character] of inserted) {
    for (const length of lengths) {
      for (const position of [0, length >> 1, length - 1]) {
        if (position >= 0)
          checkObjects(`${bodyName} ${insertedName} ${length} ${position}`, textOf(body, length, character, position));
      }
    }
  }
  console.log(bodyName, count, wrong);
  for (const length of longLengths) {
    for (const character of ["", "\n", "…", "\ud83d"]) {
      for (const position of [0, 255, 256, length - 1])
        checkObjects(`${bodyName} long ${length} ${position}`, textOf(body, length, character, position));
    }
  }
  console.log(bodyName, "long", count, wrong);
}

// 16-bit strings whose characters are Latin-1.
for (const length of lengths.concat(longLengths)) {
  for (const character of ["", "\n"]) {
    const wide = flat("…" + textOf("plain text, ", length, character, length >> 1));
    checkObjects(`narrow ${length}`, flat(wide.slice(1)));
  }
}
console.log("narrow", count, wrong);

// Nested objects, lists and gaps.
for (const length of [24, 63, 64, 65, 200, 256, 257, 5000]) {
  for (const character of ["", "\n", '"', "…", "\udc00"]) {
    const text = textOf("plain text, ", length, character, length - 2);
    const quoted = JSON.stringify(text);
    const make = (): Message => ({ name: "n", text, count: 2 });
    const value: Conversation = { title: text, first: make(), list: [make(), make()], last: text };
    const message = `{"name":"n","text":${quoted},"count":2}`;
    check(
      "nested",
      JSON.stringify(value),
      `{"title":${quoted},"first":${message},"list":[${message},${message}],"last":${quoted}}`,
    );
    for (const gap of ["\t", "  ", "…"]) {
      const inner = `{\n${gap}${gap}"name": "n",\n${gap}${gap}"text": ${quoted},\n${gap}${gap}"count": 2\n${gap}}`;
      const element = inner.replaceAll("\n" + gap, "\n" + gap + gap);
      check(
        "gap",
        JSON.stringify(value, null, gap),
        `{\n${gap}"title": ${quoted},\n${gap}"first": ${inner},\n${gap}"list": [\n${gap}${gap}${element},\n${gap}${gap}${element}\n${gap}],\n${gap}"last": ${quoted}\n}`,
      );
    }
    check(
      "replacer",
      JSON.stringify(make(), (key: string, held: unknown) => (key === "name" ? undefined : held)),
      `{"text":${quoted},"count":2}`,
    );
    check(
      "toJSON",
      JSON.stringify({ text, made: { toJSON: () => text }, last: text }),
      `{"text":${quoted},"made":${quoted},"last":${quoted}}`,
    );
  }
}
console.log("nested", count, wrong);

class Ring {
  next: Ring | null = null;
  constructor(public text: string) {}
}
const ring = new Ring(textOf("中文 text ", 200, "\n", 100));
ring.next = new Ring(ring.text);
console.log(JSON.stringify(ring).length);
ring.next.next = ring;
try {
  JSON.stringify(ring);
  console.log("no error");
} catch (error) {
  console.log((error as Error).name);
}
