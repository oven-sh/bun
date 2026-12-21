// None of the calls in "quick" needs the prelude. The test tells by the procedures that a recording marks.

const word = process.argv[2];
const [bytes, letters, named] = [Buffer.from(word), /(\w)/g, /(?<first>\w)/];
const buffer = new ArrayBuffer(8);
// These members are only made when they are first looked up.
for (const _ of new Int16Array(1)) new Int16Array(1).byteLength;
// The first use of a pattern prepares it, and a helper has the names of its groups.
(letters.test(""), named.test(""), word.match(named));
// A pattern is kept once it has been made twice.
for (let n = 0; n < 3; n++) new RegExp(word).test("");

function quick() {
  const date = new Date(2024, 1, word.length);
  const found = [
    date.getDay(),
    date.setUTCHours(1, 2),
    date.toJSON(),
    date - new Date("2024-01-01"),
    Date.UTC(2024, 1),
    Date.parse(word),
    new Date(word),
  ];
  found.push(Math.tan(1), Math.hypot(3, 4), Number(word), parseFloat(word));
  found.push(bytes.toString("hex"), Object.assign(Object.create(null), { a: 1 }, null, { b: 2 }));
  found.push(
    word.search(letters),
    named.exec(word).groups,
    word.replace(letters, letter => letter + 1),
  );
  found.push(new RegExp(word).test(word), new RegExp(named), word.match(word), word.replace(named, "$<first>"));
  found.push(date.toString(), date.toUTCString(), JSON.stringify([date]));
  found.push((word.length / 3).toLocaleString("en-US", { style: "currency", currency: "USD" }));
  found.push(word.trimEnd(), word.split(""), unescape(escape(word + "?")), word.charCodeAt());
  for (const match of word.matchAll(letters)) found.splice(1, 0, match.index);
  const [big, view] = [BigInt(word.length), new Int16Array(buffer, 2).map(x => x + 1)];
  found.push(BigInt.asUintN(64, -big * big) < big, Number(big), Uint8Array.from(word, c => c.length).slice(1));
  found.push(view.set([1]), view.byteLength, new DataView(buffer).getBigUint64(0), bytes.readUInt16BE(1));
  for (const x of view) found.push(x);
  return found;
}
if (word === "quick") quick();
if (word === "slow") new Date(NaN).getDay();
