// import.source() gives the module of the statement however the file is named.
import load from "./load.cjs";
import path from "./ops/add.wasm";
import source add from "./ops/add.wasm";

const hidden = value => JSON.parse(JSON.stringify(value));
const calls = {
  constant: () => import.source("./ops/add.wasm"),
  commonjs: load,
  path: () => import.source(path),
  url: () => import.source(new URL("./ops/add.wasm", import.meta.url).href),
  unknown: () => import.source(hidden("./ops/add.wasm")),
  object: () => import.source({ toString: () => path }),
  "written options": () => import.source("./ops/add.wasm", { with: {} }),
  "unread options": () => import.source("./ops/add.wasm", hidden({})),
};
for (const [name, call] of Object.entries(calls)) console.log(name, (await call()) === add);
for (const name of hidden(["add", "mul"])) {
  console.log(name, new WebAssembly.Instance(await import.source(`./ops/${name}.wasm`)).exports.add(3, 4));
}
const { default: none, then } = await import.source("./ops/add.wasm");
console.log(none, then);
console.log(String(calls.constant).replaceAll(" ", ""));
