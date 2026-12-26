import vm from "node:vm";

// Because of the await, no code names the functions during the build.
const context = vm.createContext({ setTimeout, setInterval, setImmediate, clearTimeout, clearInterval });
for (const text of [
  "globalThis, [setTimeout, setInterval, setImmediate, clearTimeout, clearInterval].map(f => f.name).join()",
  "new Promise(resolve => setTimeout(resolve, 1, 'timeout'))",
  "new Promise(resolve => setImmediate(resolve, 'immediate'))",
  "new Promise(resolve => { const timer = setInterval(() => resolve(clearInterval(timer)), 1); })",
  "clearTimeout(setTimeout(() => { throw 'cleared'; }, 1))",
])
  console.log(await vm.runInContext(text, context));
clearTimeout(vm.runInThisContext("setTimeout(() => console.log('cleared'), 1)" + " ".repeat(process.argv.length)));
