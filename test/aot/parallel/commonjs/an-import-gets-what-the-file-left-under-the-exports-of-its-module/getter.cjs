exports.a = 1;
Object.defineProperty(module, "exports", {
  enumerable: true,
  get() {
    return "got";
  },
});
