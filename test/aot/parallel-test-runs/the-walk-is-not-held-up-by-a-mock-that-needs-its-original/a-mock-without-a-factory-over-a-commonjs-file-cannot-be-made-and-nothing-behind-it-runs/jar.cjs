globalThis.notes = (globalThis.notes ?? "") + "jar ";
Object.defineProperty(exports, "sealed", {
  enumerable: true,
  get() {
    throw new Error("sealed");
  },
});
exports.word = "real jar";
