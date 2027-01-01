// Chains of ranges and equalities over one integer, which become a table.
const isWordPart = c => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36;
const startsWithEquality = c => c === 0 || c === 127 || (c > 9 && c < 14) || (c >= 48 && c <= 57);
const isLatin1Letter = c => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 192 && c <= 255) || c === 128;
const goesOnBeyond = c => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || (c >= 250 && c <= 256) || c === -1 || c > 290;
const isNone = c => (c < 48 || c > 57) && (c < 65 || c > 70) && (c < 97 || c > 102) && c !== 46;
const overlaps = c => (c >= 0 && c <= 20) || (c >= 10 && c <= 30) || c === 15 || (c >= 100 && c <= 128);
const ofTwo = (c, d) => (c >= 97 && c <= 122) || (d >= 65 && d <= 90) || (c >= 48 && c <= 57) || d === 95;
function kindOf(c) {
  if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90)) return 1;
  if ((c >= 48 && c <= 57) || c === 46) return 2;
  if ((c >= 9 && c <= 13) || (c >= 28 && c <= 32) || c === 160) return 3;
  return 0;
}
const units = Int32Array.from([-(2 ** 31), 2 ** 31 - 1, 65536 + 97, -256 + 97, ...Array.from({ length: 400 }, (_, i) => i - 5)]);
const answers = [];
for (let i = 0; i < units.length; i++) {
  const c = units[i] | 0;
  let answer = kindOf(c);
  if (isWordPart(c)) answer += 4;
  if (startsWithEquality(c)) answer += 8;
  if (isLatin1Letter(c)) answer += 16;
  if (goesOnBeyond(c)) answer += 32;
  if (isNone(c)) answer += 64;
  if (overlaps(c)) answer += 128;
  if (ofTwo(c, (c + 40) | 0)) answer += 256;
  answers.push(answer);
}
console.log(answers.join());
