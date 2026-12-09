// the copy "direct sum" lacks "is Empty"
function sum(a, from) {
  let s = 0;
  for (let i = from; i < a.length; i++) s = (s + (a[i] & 255)) | 0;
  return s;
}
function* inner(n) {
  for (let i = 0; i < n; i++) yield i;
}
function* outer(n) {
  yield* inner(n);
}
function last(all, f) {
  "use strict";
  for (const x of all) return f(x);
}
const byDefault = (a, b = a + 1, c = () => b) => a + b + c();
const assigns = function itself(x) {
  "use strict";
  try {
    itself = x;
  } catch (e) {
    return e.name;
  }
};
function inHead(o) {
  try {
    for (const o of o) return o;
  } catch (e) {
    return e.name;
  }
}
let total = 0, said = "";
for (let k = 0; k < 300; k++) {
  total += sum([1, 2, 3, k], k & 1) + last([k], x => x) + byDefault(k);
  for (const x of outer(5)) total += x;
  said = assigns(k) + inHead([k]);
}
console.log(total, said);
