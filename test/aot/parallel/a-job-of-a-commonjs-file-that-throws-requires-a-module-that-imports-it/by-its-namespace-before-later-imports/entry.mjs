import * as importer from "./importer.mjs";
console.log("entry", Object.keys(importer).join());
import("./thrower.cjs").then(
  thrower => console.log("thrower", Object.keys(thrower).join()),
  error => console.log("thrower", error.name),
);
await import("./later.mjs");
