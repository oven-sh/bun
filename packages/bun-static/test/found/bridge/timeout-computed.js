// The name of the module may be computed.
const scripts = process.getBuiltinModule("mv".slice(0, process.argv.length).split("").reverse().join(""));

let isDone = false;
function spin() {
  for (const end = Date.now() + 5000; Date.now() < end;);
  isDone = true;
}
try {
  scripts.runInNewContext("spin()", { spin }, { timeout: 200 });
} catch (error) {
  console.log(error.code, isDone);
}
