console.log("m5+");
Object.defineProperty(exports, "first", {
  enumerable: true,
  get() {
    console.log("m5?");
    return "m5";
  },
});
console.log("m5-");
