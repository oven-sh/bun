R.push("r");
try {
  exports.q = Object.keys(require("./m2.mjs")).join();
} catch (e) {
  R.push(e.name);
}
