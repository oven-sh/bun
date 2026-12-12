// In every unrolled turn, the constant beside the counter is part of the element's address.
// STATISTIC on x64: ConstantsFoldedIntoElementAddresses >= 16
function mix(row) {
  let hash = 0;
  for (let j = 0; j < row.length; j++) {
    hash = Math.imul(hash, 31) ^ row[j + 1];
    row[j + 1] = hash;
  }
  return hash;
}
for (let n = 0; n < 40; n++) console.log(mix(new Int32Array(n).fill(n - 20)));
