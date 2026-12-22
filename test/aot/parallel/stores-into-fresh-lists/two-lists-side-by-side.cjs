// Two lists are made and filled in turns: neither takes what the other holds.
// STATISTIC: StoresFollowedIntoFreshLists >= 1
const upTo = JSON.parse("[0,1,2,3,4,5,6]");
const data = JSON.parse('[{"x":3},{"x":"four"},{"x":5.5},{"x":null}]');
function show(list) {
  let text = list.length + "[";
  for (let i = 0; i < list.length && i < 9; i++) text += (i in list ? String(list[i]) : "-") + ",";
  return text + "]" + Object.keys(list).length;
}
function make(a, b) {
  const one = new Array(2);
  const other = new Array(2);
  one[0] = a;
  other[0] = b;
  one[1] = other[0];
  other[1] = one[0];
  return one[0] + ":" + one[1] + ":" + other[0] + ":" + other[1];
}
function run(turn) {
  let text = "";
  for (let i = 0; i < upTo[4]; i++) text += "|" + make(data[i].x, i, turn);
  return text;
}
globalThis.handed = [run, show];
for (let turn = 0; turn < 3; turn++) console.log(run(turn));
