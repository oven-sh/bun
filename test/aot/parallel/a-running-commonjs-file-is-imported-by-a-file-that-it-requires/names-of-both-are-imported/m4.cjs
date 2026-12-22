console.log("m4 begins");
Object.defineProperty(exports, "first", {
  enumerable: true,
  get() {
    console.log("m4.first is read");
    return "m4";
  },
});
console.log("m4 ends");
