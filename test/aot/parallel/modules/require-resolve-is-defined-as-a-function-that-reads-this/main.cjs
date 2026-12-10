// The same for one that Object.defineProperty() lays there.
Object.defineProperty(require, "resolve", {
  value(name) {
    return name + " " + typeof this.cache + " " + (this === require);
  },
});
console.log(require.resolve("./main.cjs"));
