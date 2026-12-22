// The list is handed to apply with a hole in it: the hole arrives as undefined.
// STATISTIC: StoresFollowedIntoFreshLists >= 1
const upTo = JSON.parse("[0,1,2,3,4,5,6]");
const data = JSON.parse('[{"x":3},{"x":"four"},{"x":5.5},{"x":null}]');
function show(list) {
  let text = list.length + "[";
  for (let i = 0; i < list.length && i < 9; i++) text += (i in list ? String(list[i]) : "-") + ",";
  return text + "]" + Object.keys(list).length;
}
const table = {
  join(a, b, c) {
    return a + "/" + b + "/" + c + "/" + arguments.length;
  },
};
const name = JSON.parse('"join"');
function make(a, b) {
  const list = new Array(3);
  list[0] = a;
  list[2] = b;
  return table[name].apply(null, list);
}
function run(turn) {
  let text = "";
  for (let i = 0; i < upTo[4]; i++) text += "|" + make(data[i].x, i, turn);
  return text;
}
globalThis.handed = [run, show];
for (let turn = 0; turn < 3; turn++) console.log(run(turn));
