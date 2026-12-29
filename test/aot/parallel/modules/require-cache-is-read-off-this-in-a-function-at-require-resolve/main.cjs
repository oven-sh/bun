// What the function that lies at require.resolve reads off its `this` is nowhere else in the program.
require.resolve = function (name) {
  return name + " " + typeof this.cache + " " + typeof this["ca" + "che"];
};
console.log(require.resolve("./x.cjs"), require("./x.cjs").name);
