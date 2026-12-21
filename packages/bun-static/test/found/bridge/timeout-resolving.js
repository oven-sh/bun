// A call of a resolving function that a timeout cuts short has either resolved the promise, or can be repeated.
import vm from "node:vm";

const context = vm.createContext({});
const thenable = vm.runInContext("var list = []; ({ then: f => list.push(f) })", context);
const drain = new vm.Script("for (; list.length; list.pop()) list[list.length - 1](1);");
const turn = () => new Promise(resolve => setImmediate(resolve));
async function main() {
  let pending = 0;
  for (let round = 0; round < 30; round++) {
    for (let n = 0; n < 5000; n++, pending++) Promise.resolve(thenable).then(() => pending--);
    await turn();
    try {
      drain.runInContext(context, { timeout: 1 });
    } catch {}
    drain.runInContext(context);
  }
  await turn();
  console.log("pending", pending);
}
main();
