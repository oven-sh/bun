// Latin-1 substrings are ordered without a call into the run time, against each other and against flat strings, whatever their lengths.
// COUNT: operation:operationAOTCompareStrings <= 2000
const flat = text => JSON.parse(JSON.stringify(text));
const part = text => flat(`<<${text}>>`).slice(2, -2);

function typed(a, b) {
  return +(a < b) | (+(a <= b) << 1) | (+(a > b) << 2) | (+(a >= b) << 3);
}
function untyped(a, b) {
  return +(a < b) | (+(a <= b) << 1) | (+(a > b) << 2) | (+(a >= b) << 3);
}
let hash = untyped(1, flat(null));
function compare(a, b) {
  for (const [left, right] of [[part, part], [part, flat], [flat, part]]) {
    hash = (hash * 31 + typed(String(left(a)), String(right(b))) + 16 * typed(String(left(b)), String(right(a)))) | 0;
    hash = (hash * 31 + untyped(left(a), right(b)) + 16 * untyped(left(b), right(a))) | 0;
  }
}

const long = "the quick brown fox jumps over ".repeat(10);
for (const length of [...Array(35).keys(), 255, 256]) {
  const text = long.slice(0, length);
  for (const other of [text, text + "\0", text + "zz", "", "t"]) compare(text, other);
  for (let at = 0; at < length; at++)
    for (const units of ["\0\xff", "\xff\0"]) compare(text, (text.slice(0, at) + units + text.slice(at + 2)).slice(0, length));
  console.log(length, hash);
}
for (const [a, b] of [[long, long], [long + "a", long + "b"], ["abcĀ", "abc\xff"], ["€abc", "€abd"]]) compare(a, b);

// As a property name, a base adopts the characters of the atom, which are 16 bits wide here.
const names = { [flat("€the base of two substrings, long enough").slice(1)]: 1 };
const base = flat(["the base of two substrings", "long enough"].join(", "));
const [first, second] = [base.slice(4, 20), base.slice(9, 30)];
console.log(hash, names[base], typed(String(first), String(second)), untyped(second, first), untyped(first, long + hash));
