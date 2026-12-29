const proto = {
  run: runs.length,
  describe() {
    return this.run;
  },
};
runs.push(() => [
  Object.create(proto).describe(),
  { __proto__: proto, a: 1 }.describe(),
  Object.setPrototypeOf({ a: 1 }, proto).describe(),
]);
if (runs.length < 3) throw new Error("not yet");
module.exports = proto;
