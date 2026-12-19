// A callback fills the stack below it with an object's address and returns. The frames of later turns lie over that, and do not write all of their slots.
// The first Bun.gc() runs in those frames and may find the address. The one in the next turn must not.
function count() {
  return arguments.length;
}
function fillStack() {
  const object = {};
  const weak = new WeakRef(object);
  Reflect.apply(count, null, new Array(1000).fill(object));
  return weak;
}
async function check(when) {
  for (const schedule of [setTimeout, setImmediate]) {
    const weak = await new Promise(resolve => schedule(() => resolve(fillStack())));
    for (let round = 0; round < 2; round++) {
      await new Promise(resolve => schedule(resolve));
      Bun.gc(true);
    }
    console.log(when, schedule.name, weak.deref() === undefined ? "collected" : "held");
  }
}

await check("loading");
check("loaded");

/* Output:
loading setTimeout collected
loading setImmediate collected
loaded setTimeout collected
loaded setImmediate collected
*/
