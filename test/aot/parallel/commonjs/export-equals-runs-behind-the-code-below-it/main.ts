// `export = value` runs at the end of its file, wherever it is written
import Below = require("./class.ts");
import counted = require("./counted.ts");
import narrowed = require("./narrowed.ts");
import closure = require("./closure.ts");
import kinds = require("./kinds.ts");
import stored = require("./stored.ts");
import twice = require("./twice.ts");
import joined = require("./without-semicolons.ts");
import shown = require("./shown.ts");
import left = require("./left.ts");

console.log(new Below().name(), counted, narrowed, closure(), kinds, stored, twice, joined, left);
console.log(String(shown.add).replace(/\s+/g, " "), shown.add(1), shown.place(), shown.placeOfExport);
console.log(new shown.Failure().stack!.includes("shown.ts"));
try {
  shown.missing();
} catch (error) {
  console.log((error as Error).message, shown.placeOf(error as Error));
}
