// Under: --aot-testing=Threads: the run time starts the file, and must leave the read of its exports to the code
require("./styles.cjs");
console.log(globalThis.made);
function load() {
  require("./styles.cjs");
}
load();
load();
console.log(globalThis.made, require("./styles.cjs").count);
