// A push, a store at the length behind it, and a push again. Behind the push the length is no longer in sight: no store is followed; the answers must be right.
const upTo = JSON.parse("[0,1,2,3,4,5,6]");
const data = JSON.parse('[{"x":3},{"x":"four"},{"x":5.5},{"x":null}]');
function show(list) {
  let text = list.length + "[";
  for (let i = 0; i < list.length && i < 9; i++) text += (i in list ? String(list[i]) : "-") + ",";
  return text + "]" + Object.keys(list).length;
}
function make(a, b, c) {
  const list = [];
  list.push(a);
  list[1] = b;
  list.push(c);
  return list.length + ":" + list[0] + ":" + list[1] + ":" + list[2];
}
function run(turn) {
  let text = "";
  for (let i = 0; i < upTo[4]; i++) text += "|" + make(data[i].x, i, turn);
  return text;
}
globalThis.handed = [run, show];
for (let turn = 0; turn < 3; turn++) console.log(run(turn));
