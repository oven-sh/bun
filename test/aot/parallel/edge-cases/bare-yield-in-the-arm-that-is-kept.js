// The arm that is kept of a decided conditional ends in a `yield` without an operand.
function* steps(flag) {
  let stored;
  const first = true ? yield : 0;
  const second = false ? 0 : (stored = yield);
  const third = true ? (flag ? 0 : yield) : 0;
  return [first, second, stored, third];
}
const iterator = steps(false);
for (const sent of "abcd") console.log(iterator.next(sent));
