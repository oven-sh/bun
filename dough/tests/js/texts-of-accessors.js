// How the accessors of built-in objects print
const seen = new Set();
function show(o, path) {
  if (Object(o) !== o || seen.has(o)) return;
  seen.add(o);
  const said = [];
  for (const key of Reflect.ownKeys(o)) {
    const { get, set } = Object.getOwnPropertyDescriptor(o, key);
    for (const f of [get, set]) if (f) said.push(Function.prototype.toString.call(f).replace(/^function (.*)\(\) \{ \[native code\] \}$/s, "$1").slice(0, 30));
  }
  if (said.length > 0) console.log(path, said.join());
}
const names = "Object Function Array Symbol RegExp Map Set Promise ArrayBuffer SharedArrayBuffer DataView DisposableStack Buffer Blob URL URLSearchParams Request Response Event AbortSignal MessagePort " +
  "Worker TextDecoder DOMException ReadableStream WebSocket Performance";
for (const name of names.split(" ")) show(globalThis[name], name), show(globalThis[name].prototype, name + ".prototype");
show(Object.getPrototypeOf(Int8Array.prototype), "TypedArray.prototype");
show(navigator, "navigator");
show(require("node:vm").runInNewContext("Map.prototype"), "another Map.prototype");
show(require("node:vm").runInNewContext("DataView.prototype"), "another DataView.prototype");
const buffer = require("node:buffer"), { Blob: blob } = buffer;
buffer.File = 1;
console.log(buffer.File, blob === Blob, Object.keys(Object.getOwnPropertyDescriptor(buffer, "Blob")).join(), Object.getOwnPropertyDescriptor(require("node:module"), "wrapper").get.name);
