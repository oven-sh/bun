// This program does not spell the name of the module, so it is closed.
import { createRequire } from "node:module";

const load = createRequire("/main.js");
const vm = load("v" + (process.argv[9] ?? "m"));
const thenable = vm.runInNewContext(`({
  seen: "",
  then(f, g) {
    this.seen += [f instanceof Function, g instanceof Function] + " ";
    f({ then: h => h(h instanceof Function) });
  },
})`);
async function main() {
  console.log(await thenable, await new Promise(resolve => resolve(thenable)), await Promise.race([thenable]));
  console.log(await Promise.resolve().then(() => thenable), await Promise.resolve(1).finally(() => thenable));
  console.log(await { then: Function.prototype.bind.call(thenable.then, thenable) }, thenable.seen);
}
main();
