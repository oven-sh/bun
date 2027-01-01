// Loops that only step a position over a class of code units take up to sixteen at a time.
function word(text, i) {
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95)) break;
  }
  return i;
}
function quoted(text, i) {
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34 || c === 10 || c === 0x2028 || c === 0xfeff) break;
    if (c === 92) i++;
  }
  return i;
}
function letters(text, i, end) {
  while (i < end && (text.charCodeAt(i) | 32) >= 97 && (text.charCodeAt(i) | 32) <= 122) i++;
  return i;
}
function manyRanges(text, i) {
  while (i < text.length && (text.charCodeAt(i) & 15) !== 0) i++;
  return i;
}
let lines = 0;
function counting(text, i) {
  for (; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 42) break;
    if (c === 10) lines++;
  }
  return i;
}

let hash = 0;
function scan(text, start) {
  for (const end of [word(text, start), quoted(text, start), letters(text, start, start + 20), letters(text, start, 99), manyRanges(text, start), counting(text, start)])
    hash = (hash * 31 + end) | 0;
}
const run = "someLettersThatGoOnAndOnForMoreThanThreeTimesSixteenUnits";
for (const tail of ["", "€"]) {
  for (const unit of [...Array(258).keys(), 0x161, 0x2028, 0x6100, 0x7fff, 0x8061, 0xfeff, 0xffff])
    for (const at of [1, 2, 9, 16, 17, 18, 35]) scan([run.slice(0, at), String.fromCharCode(unit), '"'.repeat(at & 1), run, tail].join(""), hash & 1);
  // The letters go on behind the end of each substring.
  const base = [run, run, tail].join("");
  for (let length = 0; length < 70; length++) for (let start = -2; start < 4; start++) scan(base.slice(3, 3 + length), start);
  console.log(hash, lines);
}
