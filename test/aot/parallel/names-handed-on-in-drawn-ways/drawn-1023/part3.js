export * from "./part1.js";
import { n2 as taken_0_n2 } from "./part0.js";
export { taken_0_n2 as n2 };
export class own3_0 {
  static tell() {
    return "own3_0@part3 " + this.name;
  }
}
export let n5 = function () {
  return "n5@part3 on " + (this === undefined ? "nothing" : Object.keys(this).join("+"));
};
