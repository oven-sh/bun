// BUN_JSC_useWasm=0 takes the global WebAssembly away, and with it all that lies below it. The engine names a maker of WebAssembly in every realm, and under the variable that maker makes nothing. Each call below the name throws what a read of a member of undefined throws.
// Env: BUN_JSC_useWasm=0
const told = [];
for (let turn = 0; turn < 3; turn++) {
  try {
    told.push(WebAssembly.Module.exports({}).length);
  } catch (error) {
    told.push(error.constructor.name);
  }
}
function imports(turn) {
  return WebAssembly.Module.imports({ turn }).length;
}
let thrown = 0;
for (let turn = 0; turn < 200; turn++) {
  try {
    imports(turn);
  } catch (error) {
    if (error instanceof TypeError) thrown++;
  }
}
let never = 0;
for (const item of JSON.parse("[]")) never += WebAssembly.Module.exports(item).length;
console.log(told.join(","), thrown, never);
