import { isDeepStrictEqual } from "node:util";

console.log("start");

// The engine gets a comparison once, and not again for each child.
let reads = 0;
class Child {
  constructor(parent) {
    this.parent = parent;
  }
}
Child.prototype[Symbol.toStringTag] = "Child";
function family() {
  const parent = {
    get name() {
      return (reads++, "a");
    },
  };
  return Object.assign(parent, { children: Array.from({ length: 100 }, () => new Child(parent)) });
}
console.log(Bun.deepEquals(family(), family()), isDeepStrictEqual(family(), family()), reads < 20);

for (const style of ["unit", "currency"])
  try {
    new Intl.NumberFormat("en", { style });
  } catch (error) {
    console.log(error.message);
  }
/(kept)/.test("kept");
for (const C of [Intl.DateTimeFormat, Intl.NumberFormat]) {
  const formatter = new C("en-u-nu-arab", { timeZone: "UTC" });
  console.log(formatter.format(1), Object.getPrototypeOf(formatter) === C.prototype, RegExp.$1);
}
console.log(new Intl.Collator("en-u-kn").resolvedOptions().locale);
console.log((1).toLocaleString(new Intl.Locale("en", { numberingSystem: "arab" })));
console.log([Buffer.alloc(0).toString("unknown")]);

Object.prototype.tag = "ar";
console.log(new Intl.RelativeTimeFormat("de").formatToParts(1, "day")[0].value);
delete Object.prototype.tag;
