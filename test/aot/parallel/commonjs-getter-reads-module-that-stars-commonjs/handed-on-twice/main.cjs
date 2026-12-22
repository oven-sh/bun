const names = require("./more.mjs");
console.log(names.number, typeof names.double);
function all() {
  return require.cache;
}
