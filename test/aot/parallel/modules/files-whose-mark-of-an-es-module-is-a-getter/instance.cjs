class Exports {
  default = "own default";
  a = 1;
  get __esModule() {
    (globalThis.log ??= []).push("class getter");
    return true;
  }
}
module.exports = new Exports();
