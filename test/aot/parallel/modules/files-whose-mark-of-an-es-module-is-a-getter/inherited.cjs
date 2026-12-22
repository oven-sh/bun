const above = {
  get __esModule() {
    (globalThis.log ??= []).push("inherited getter");
    return true;
  },
};
module.exports = Object.assign(Object.create(above), { default: "own default", a: 1 });
