exports.default = "own default";
exports.a = 1;
Object.defineProperty(exports, "__esModule", {
  enumerable: true,
  get() {
    (globalThis.log ??= []).push("own getter");
    return true;
  },
});
Object.defineProperty(exports, "z", {
  enumerable: true,
  get() {
    (globalThis.log ??= []).push("z");
    return 2;
  },
});
