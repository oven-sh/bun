require("./plain.cjs");
delete require.cache[require.resolve("./plain.cjs")];
import("./plain.cjs").then(() => console.log("runs", globalThis.runs));
// DECLARED: docs/compiler/compatibility.mdx: `delete require.cache[path]` has no effect on the files of an executable.
/* Output:
run 1
runs 1
*/
