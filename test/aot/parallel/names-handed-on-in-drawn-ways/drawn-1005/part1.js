export * from "./part0.js";
export { own0_1 as n2 } from "./part0.js";
export class n1 {
  static tell() {
    return "n1@part1 " + this.name;
  }
}
export let n5 = function () {
  return "n5@part1 on " + (this === undefined ? "nothing" : Object.keys(this).join("+"));
};
