// STATISTIC: HierarchiesExpectedByNames = 0
class Value {
  kind() {
    return 1;
  }
}
class Binary extends Value {
  constructor(bytes) {
    super();
    this.bytes = bytes;
  }
  length() {
    return this.bytes.length;
  }
  value() {
    return this.bytes.join();
  }
}
class Identifier extends Binary {
  constructor(bytes) {
    super(bytes);
  }
  text() {
    return this.value() + "#";
  }
}
const bag = {};
bag.write = function (destination, source, offset) {
  if (source.length === 0) return 0;
  if (source.length > 25) return null;
  if (destination.length - offset < source.length) return null;
  for (let at = 0, to = offset; at < source.length; at++, to++) {
    const unit = source.charCodeAt(at);
    if (unit > 127) return null;
    destination[to] = unit;
  }
  return source.length;
};
const writeText = bag[JSON.parse('"write"')];
const [nameOfLength, nameOfReader] = JSON.parse('["length","charCodeAt"]');
const made = (count, reader) => {
  const object = {};
  object[nameOfLength] = count;
  object[nameOfReader] = reader;
  return object;
};
const texts = [
  "",
  "a",
  "name",
  "identifier",
  "café",
  "a longer text of letters",
  "x".repeat(26),
  "\u{1f600}",
  new String("boxed"),
  "left" + String(Math.random()).slice(0, 0),
];
const others = [made(3, at => 65 + at), [1, 2], made("2", at => ({ valueOf: () => 66 + at }))];
const failing = [
  new Binary([1, 2, 3]),
  new Identifier([4]),
  null,
  undefined,
  7,
  Symbol.iterator,
  made(1),
  made(2, at => {
    if (at) throw new Error("at " + at);
    return 1;
  }),
];
for (let turn = 0; turn < 300; turn++)
  for (const destination of [new Uint8Array(40), Buffer.alloc(40), new Array(40).fill(0)])
    for (const [place, value] of [...texts, ...others, ...failing].entries()) {
      let said;
      try {
        said = writeText(destination, value, place % 7);
      } catch (error) {
        said = error.name;
      }
      if (turn === 0 || turn === 299) console.log(place, said, Array.from(destination).join());
    }
console.log(writeText(new Binary([1]), "ab", 0), new Identifier([5, 6]).length(), new Identifier([5, 6]).text());
