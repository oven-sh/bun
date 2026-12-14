// A file that had run to its end stays as it is. One that was under way runs again.
for (globalThis.attempt = 1; globalThis.attempt < 5; globalThis.attempt++) {
  try {
    const outer = require("./outer.cjs");
    console.log(outer.text(), outer.inner.value(), outer.done.runs);
    outer.inner.step();
  } catch (error) {
    console.log("caught", error.message);
  }
}
console.log(require("./inner.cjs").value(), require("./done.cjs").runs, globalThis.log.join());
