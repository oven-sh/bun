exports.default = "own default";
Object.defineProperty(exports, "__esModule", {
  get() {
    (globalThis.log ??= []).push("hidden getter");
    return true;
  },
});
