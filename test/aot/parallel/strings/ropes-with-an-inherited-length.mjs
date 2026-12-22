class Rope {
  get length() {
    return this.count;
  }
}
class Leaf extends Rope {
  constructor(text) {
    super();
    this.count = text.length;
    this.text = text;
  }
  charCodeAt(at) {
    return this.text.charCodeAt(at);
  }
}
class Branch extends Rope {
  constructor(left, right) {
    super();
    this.count = left.length + right.length;
    this.left = left;
    this.right = right;
  }
  charCodeAt(at) {
    return at < this.left.length ? this.left.charCodeAt(at) : this.right.charCodeAt(at - this.left.length);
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
const leaves = [new Leaf(""), new Leaf("abc"), new Leaf("some longer text")];
const ropes = [...leaves, new Branch(leaves[1], leaves[2]), new Branch(new Branch(leaves[1], leaves[0]), leaves[2])];
const all = [...ropes, "plain", new String("boxed"), made(2, at => at + 1), [1], null];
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
Leaf.prototype.charCodeAt = function () {
  return 7;
};
console.log(
  all
    .slice(0, 5)
    .map(each => hash(each))
    .join(),
);
