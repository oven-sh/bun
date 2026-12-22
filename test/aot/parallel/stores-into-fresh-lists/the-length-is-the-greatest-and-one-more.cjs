// The greatest length that a list may have, and one more, which throws.
// STATISTIC: StoresFollowedIntoFreshLists >= 1
const upTo = JSON.parse("[0,1,2,3,4,5,6]");
const data = JSON.parse('[{"x":3},{"x":"four"},{"x":5.5},{"x":null}]');
function show(list) {
  let text = list.length + "[";
  for (let i = 0; i < list.length && i < 9; i++) text += (i in list ? String(list[i]) : "-") + ",";
  return text + "]" + Object.keys(list).length;
}
function make(a) {
  const list = new Array(4294967295);
  list[0] = a;
  list[4294967294] = a;
  let more;
  try {
    more = new Array(4294967296).length;
  } catch (error) {
    more = error.name;
  }
  return list.length + ":" + list[0] + ":" + list[4294967294] + ":" + (1 in list) + ":" + more;
}
function run(turn) {
  let text = "";
  for (let i = 0; i < upTo[4]; i++) text += "|" + make(data[i].x, i, turn);
  return text;
}
globalThis.handed = [run, show];
for (let turn = 0; turn < 3; turn++) console.log(run(turn));
