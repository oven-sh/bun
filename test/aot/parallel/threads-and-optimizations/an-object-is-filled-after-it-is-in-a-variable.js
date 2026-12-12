// No call stands between the store of the variable and those of the fields, and another thread sees the object without them.
// Env: BUN_JSC_useJSThreads=1
let current;
let turns = 0;
let stop = false;

function make() {
  const made = {};
  current = made;
  made.first = { text: "first" };
  made.last = { text: "last" };
}

make();
const reader = new Thread(() => {
  let wrong = 0;
  for (; !stop; turns++) {
    const last = current.last;
    if (last !== undefined && last.text !== "last") wrong++;
  }
  return wrong;
});
for (let made = 0; made < 20000 || turns < 20000; made++) make();
stop = true;
console.log(reader.join());
