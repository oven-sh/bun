// A directory that is opened and let go is closed when it is collected, and native code warns of that. The printer of warnings is compiled for whoever opens one.
// Env: NODE_REDIRECT_WARNINGS=/dev/stdout
const fs = require("node:fs");
Object.defineProperty(process, "pid", { value: 1 });
process.argv0 = "/somewhere/a tool";
let warnings = 0;
process.on("warning", () => {
  warnings++;
});
(() => {
  fs.opendirSync(".");
})();
let rounds = 0;
function look() {
  if (warnings === 0 && rounds++ < 100) {
    Bun.gc(true);
    setImmediate(look);
    return;
  }
  console.log("warned", warnings);
  // Two runs that never warn would agree. A reference that does not end with 0 fails the program.
  if (warnings !== 1) process.exitCode = 1;
}
setImmediate(look);
