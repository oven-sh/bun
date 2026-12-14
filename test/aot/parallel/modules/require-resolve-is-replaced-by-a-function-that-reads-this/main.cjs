// A function that a program stores as require.resolve is called with require as its `this`.
require.resolve = function (name) {
  return name + " " + typeof this.cache + " " + typeof this.extensions + " " + (this.cache === require.cache);
};
console.log(require.resolve("./x.cjs"), require("./x.cjs").name);
