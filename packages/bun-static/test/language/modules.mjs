import marked from "./files/marked.cjs";
import * as namespace from "./files/plain.mjs";
import sloppy from "./files/sloppy.cjs";

console.log(marked, sloppy.early, sloppy.probe());
console.log(
  namespace[Symbol.toStringTag],
  Reflect.set(namespace, "file", 1),
  namespace.file,
  namespace.url === import.meta.url,
);
console.log(namespace.loaded, { ...new namespace.Keyed() });
export function then(resolve) {
  resolve(console.log(Object.keys(this)));
}
