require("./hands-on.mjs");
console.log("end");
function reload(key) {
  delete require.cache[key];
}
