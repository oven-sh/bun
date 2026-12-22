// for-of walks the list with a hole in it.
// STATISTIC: StoresFollowedIntoFreshLists >= 1
const upTo = JSON.parse("[0,1,2,3,4,5,6]");
const data = JSON.parse('[{"x":3},{"x":"four"},{"x":5.5},{"x":null}]');
function show(list) {
  let text = list.length + "[";
  for (let i = 0; i < list.length && i < 9; i++) text += (i in list ? String(list[i]) : "-") + ",";
  return text + "]" + Object.keys(list).length;
}
function make(a, b) {
  const list = new Array(3);
  list[0] = a;
  list[2] = b;
  let text = "";
  for (const one of list) text += one + ",";
  return text;
}
function run(turn) {
  let text = "";
  for (let i = 0; i < upTo[4]; i++) text += "|" + make(data[i].x, i, turn);
  return text;
}
globalThis.handed = [run, show];
for (let turn = 0; turn < 3; turn++) console.log(run(turn));
