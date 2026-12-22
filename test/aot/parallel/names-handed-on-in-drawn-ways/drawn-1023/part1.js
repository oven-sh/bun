export * from "./part0.js";
export * as space1_1 from "./part0.js";
export let n4 = function () {
  return "n4@part1 on " + (this === undefined ? "nothing" : Object.keys(this).join("+"));
};
const inner_own1_1 = {
  told: "own1_1@part1",
  tell() {
    return this.told;
  },
};
export { inner_own1_1 as own1_1 };
