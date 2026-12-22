class Cursor {
  constructor(text, from) {
    this.text = text;
    this.from = from;
  }
  get length() {
    return this.text.length - this.from;
  }
  charCodeAt(at) {
    return this.text.charCodeAt(this.from + at);
  }
}
const [nameOfLength, nameOfReader] = JSON.parse('["length","charCodeAt"]');
const made = (count, reader) => {
  const object = {};
  object[nameOfLength] = count;
  object[nameOfReader] = reader;
  return object;
};
const bag = {};
bag.hash = function (source) {
  let sum = 0;
  if (source.length === 0) return -1;
  if (source.length > 1000) return -2;
  for (let at = 0; at < source.length; at++) sum = (sum * 31 + source.charCodeAt(at)) | 0;
  return sum;
};
const hash = bag[JSON.parse('"hash"')];
const all = [
  new Cursor("", 0),
  new Cursor("abc", 0),
  new Cursor("a text read from its middle", 7),
  "plain",
  new String("boxed"),
  made(2, at => at + 1),
  [1],
  null,
];
for (let turn = 0; turn < 300; turn++)
  for (const [place, value] of all.entries()) {
    let said;
    try {
      said = hash(value);
    } catch (error) {
      said = error.name;
    }
    if (turn === 0 || turn === 299) console.log(place, said);
  }
Cursor.prototype.charCodeAt = function () {
  return 7;
};
console.log(
  all
    .slice(0, 5)
    .map(each => hash(each))
    .join(),
);
