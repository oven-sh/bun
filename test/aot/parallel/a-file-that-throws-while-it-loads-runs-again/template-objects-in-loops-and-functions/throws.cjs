const tag = strings => strings;
const arrays = new Set();
for (let turn = 0; turn < 50; turn++) arrays.add(tag`loop ${turn}`);
const inBody = arrays.size;
function inFunction(turn) {
  return tag`function ${turn}`;
}
function closureIn(turn) {
  return () => tag`closure ${turn}`;
}
function* given() {
  for (let turn = 0; turn < 3; turn++) yield tag`generator ${turn}`;
}
function all() {
  const found = [inBody];
  for (const make of [inFunction, turn => closureIn(turn)(), () => [...given()]]) {
    const made = new Set();
    for (let turn = 0; turn < 50; turn++) made.add(make(turn)).add(make(-turn));
    const each = new Set([...made].flatMap(one => (Array.isArray(one[0]) ? one : [one])));
    for (const one of each) arrays.add(one);
    found.push(each.size);
  }
  const inLoop = new Set();
  for (let turn = 0; turn < 50; turn++) inLoop.add(tag`loop of a function ${turn}`);
  for (const one of inLoop) arrays.add(one);
  found.push(inLoop.size, arrays.size);
  return found;
}
globalThis.left.push({ all, arrays });
if (++globalThis.attempt < 3) throw new Error(`attempt ${attempt}`);
