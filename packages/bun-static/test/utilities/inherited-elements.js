// Elements of Array.prototype fill the holes of the program's arrays, and leave those of the library alone.
import { checkpoint, log } from "../system/common.js";

async function useHost() {
  const headers = new Headers([["a", "b"]]);
  (headers.append("c", "d"), headers.append("a", "e"));
  const form = new FormData();
  (form.append("a", "b"), form.append("a", "c"));
  return [
    new URLSearchParams("a=1&a=2&a=3").toJSON(),
    headers.toJSON(),
    form.getAll("a"),
    await new Blob(["a", , "c"]).text(),
  ];
}
for (const descriptor of [{ get: () => "b" }, { get: () => "b", set() {} }, { value: "b" }]) {
  Object.defineProperty(Array.prototype, 1, { ...descriptor, configurable: true });
  const results = useHost();
  delete Array.prototype[1];
  log(await results);
}
checkpoint();
const { runInThisContext } = await import("node:vm");
const read = runInThisContext("list => [list[1], 1 in list, 3 in list].join()" + process.argv.slice(9));
Array.prototype[1] = "b";
const found = read(["a", , "c"]);
delete Array.prototype[1];
log(found, read(["a", , "c"]));
