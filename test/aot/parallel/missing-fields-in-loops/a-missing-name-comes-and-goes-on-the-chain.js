// A loop that compares a missing property keeps that it is missing, so it claims a row anew when the name has come to the chain.
// The other loop does not, nor for its own name beside the chain. https://github.com/oven-sh/bun/issues/51837
// COUNT: operation:operationAOTClaimReadGroupRow >= 300
// COUNT: operation:operationAOTClaimReadGroupRow <= 320
const rounds = JSON.parse("200") | 0;
const [list, top, beside] = JSON.parse('[[{"n":1},{"n":2}], {}, {}]');
for (const row of list) Object.setPrototypeOf(row, top);
globalThis.heir = Object.create(beside);

function equals() {
  let count = 0;
  for (let i = 0; i < rounds; i++) if (list[i & 1].tag === 1) count++;
  return count;
}
function isTruthy() {
  let count = 0;
  for (let i = 0; i < rounds; i++) {
    const row = list[i & 1];
    count = (count + row.n) | 0;
    if (row.flag) count++;
  }
  return count;
}
function comeAndGo(holder, name) {
  Object.defineProperty(holder, name, { configurable: true, value: 1 });
  delete holder[name];
}

const [tag, flag] = JSON.parse('["tag", "flag"]');
let total = 0;
for (let i = 0; i < 300; i++) {
  total += equals() + isTruthy();
  comeAndGo(top, tag);
  comeAndGo(beside, flag);
}
console.log(total);
