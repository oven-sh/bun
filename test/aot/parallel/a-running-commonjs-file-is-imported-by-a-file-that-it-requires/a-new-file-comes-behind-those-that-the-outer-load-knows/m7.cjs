console.log("m7+");
Object.defineProperty(exports, "first", {
  enumerable: true,
  get() {
    console.log("m7?");
    return "m7";
  },
});
console.log("m7-");
