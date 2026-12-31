// Generated lines give the values, offsets and errors of plain Bun: whole, cut short, and with bytes that are no JSON or no UTF-8.
// COUNTER: JSONParseFastPaths >= 800
const repeat = (letter, count) => Buffer.alloc(count, letter).toString();
const turns = Number(process.argv[2] ?? 300);
let seed = Number(process.argv[3] ?? 1);
const below = count => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % count;
const pick = list => list[below(list.length)];
const some = (most, make) => Array.from({ length: below(most + 1) }, make);

const escapes = String.raw`\n \" \\ \/ \b \f \r \t \u0000 \u00e9 \u0100 \uD83D \ude00`.split(" ");
const characters = [..."\x7f\x80é\xff\u0100\u07ff\u0800日\ud7ff\ue000\uffff\u{10000}😀\u{10ffff}"];
const damage =
  "00 0a 1f 22 5c 2c 7d 20 5c78 5c7531 80 c080 c1bf c2 e09fbf e381 eda080 f08fbfbf f09f98 f4908080 f8908080 ff";
let pieces;
const text = most => `"${some(most, () => repeat("a", below(pick([1, 8, 70]))) + pick(pieces)).join("")}"`;
const name = () => (below(8) ? pick(['"id"', '"name"', '"rows"', '"0"', '"__proto__"', '""']) : text(2));
function value(depth) {
  switch (below(depth ? 7 : 3)) {
    case 0:
      return pick(["0", "-0", "12", "1.5e3", "12345678901", "true", "false", "null", '{"again":[1,"and again"]}']);
    case 1:
      return text(pick([1, 1, 4, 4, 30, 200]));
    case 2:
      return `"${repeat("b", pick([0, 1, 14, 15, 16, 17, 256, 257]))}"`;
    case 3:
      return `[${some(4, () => value(depth - 1)).join(pick([",", ",", ",\n "]))}]`;
    default:
      return `{${some(5, () => name() + ":" + value(depth - 1)).join()}}`;
  }
}
const digest = parsed => Bun.hash(JSON.stringify(parsed) + Bun.inspect(parsed));
function parse(source) {
  try {
    return digest(JSON.parse(source));
  } catch (error) {
    return error.name;
  }
}

for (const sequence of damage.split(" ")) {
  const line = Buffer.from(`["${repeat("z", 300)}"]\n`);
  line.write(sequence, 100, "hex");
  const { values, read, done, error } = Bun.JSONL.parseChunk(line);
  console.log(sequence, read, done, error?.name, digest(values));
}

// Text without names, or the many odd names here would send the later turns to the generic parser.
const nameless = Buffer.from(`"${repeat("a", 64_000)}"\n`);
for (let turn = 0; turn < turns; turn++) {
  Bun.JSONL.parseChunk(nameless);
  pieces = pick([escapes, escapes.slice(0, 10), [...escapes, ...characters], ["", "", pick(characters)]]);
  let bytes = Buffer.from(some(pick([1, 1, 4, 30]), () => value(2) + pick(["\n", "\n", "\r\n", " \n\n\t"])).join(""));
  const at = below(bytes.length + 1);
  if (turn % 4 === 1) bytes = bytes.subarray(0, at);
  if (turn % 4 === 2) bytes.write(pick(damage.split(" ")), at, "hex");
  const { values, read, done, error } = Bun.JSONL.parseChunk(bytes);
  console.log(values.length, read, done, error?.name, digest(values));
  console.log(parse(bytes.toString("utf8")), parse(bytes.toString("latin1")));
}
