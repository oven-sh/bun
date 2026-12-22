// An embedded file has a module source, but no Worker starts from it: that runs the WASI runner, which is not compiled.
import path from "./add.wasm";

console.log((await import.source(path)) instanceof WebAssembly.Module);
const worker = new Worker(path);
const { message } = await new Promise(resolve => {
  worker.onerror = resolve;
  worker.addEventListener("close", resolve);
});
console.log(message.includes(`Cannot load '${path}'`));
/* Output:
true
true
*/
