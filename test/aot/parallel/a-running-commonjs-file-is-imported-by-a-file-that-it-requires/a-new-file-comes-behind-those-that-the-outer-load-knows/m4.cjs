console.log("m4+");
Object.defineProperty(exports, "first", {
  enumerable: true,
  get() {
    console.log("m4?");
    return "m4";
  },
});
console.log("m4-");
