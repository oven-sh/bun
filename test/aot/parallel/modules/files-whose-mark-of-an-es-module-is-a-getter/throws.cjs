class Exports {
  default = "own default";
  a = 1;
  get __esModule() {
    (globalThis.log ??= []).push("throws");
    throw new Error("thrown");
  }
}
module.exports = new Exports();
