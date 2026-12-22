// Drawn by test/aot/tools/draw-names-handed-on-by-stars.py, seed 1067.
import * as main_all_0 from "./part1.js";
import { own1_1 as main_2 } from "./part2.js";
import { space1_2 as main_3 } from "./part2.js";
import { space1_1 as main_4 } from "./part2.js";
try {
  console.log("main_all_0.own1_1", String(main_all_0.own1_1));
} catch (error) {
  console.log("main_all_0.own1_1", "threw", error.constructor.name);
}
console.log("import()", Object.keys(await import("./part1.js")).join());
try {
  console.log("main_2", String(main_2));
} catch (error) {
  console.log("main_2", "threw", error.constructor.name);
}
try {
  console.log("typeof main_3.n0.missing", String(typeof main_3.n0.missing));
} catch (error) {
  console.log("typeof main_3.n0.missing", "threw", error.constructor.name);
}
try {
  console.log("main_3.n0.space1_2.own1_1", String(main_3.n0.space1_2.own1_1));
} catch (error) {
  console.log("main_3.n0.space1_2.own1_1", "threw", error.constructor.name);
}
try {
  console.log("main_3.n0.own1_1", String(main_3.n0.own1_1));
} catch (error) {
  console.log("main_3.n0.own1_1", "threw", error.constructor.name);
}
try {
  console.log("main_3.n4()", String(main_3.n4()));
} catch (error) {
  console.log("main_3.n4()", "threw", error.constructor.name);
}
try {
  console.log("Object.keys(main_4.n3.space1_2).join()", String(Object.keys(main_4.n3.space1_2).join()));
} catch (error) {
  console.log("Object.keys(main_4.n3.space1_2).join()", "threw", error.constructor.name);
}
