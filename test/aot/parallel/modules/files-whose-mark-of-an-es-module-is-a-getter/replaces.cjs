class Exports {
  default = "own default";
  a = 1;
  get __esModule() {
    (globalThis.log ??= []).push("replaces");
    module.exports = { default: "replaced" };
    return true;
  }
}
module.exports = new Exports();
