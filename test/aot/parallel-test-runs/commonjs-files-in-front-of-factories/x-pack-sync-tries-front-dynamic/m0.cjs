globalThis.R.push("m0");
try {
  globalThis.R.push("saw " + require("pack").v);
} catch (e) {
  globalThis.R.push(e.name);
}
exports.z = 0;
