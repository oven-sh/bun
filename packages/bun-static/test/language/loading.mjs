import { readdirSync, readFileSync } from "node:fs";
import counter, * as counted from "./files/counter.cjs";
import { late, Late, sum } from "./files/waits.mjs";
import { after } from "./files/follows.mjs";
import "./files/overtakes.mjs";
import { ring } from "./files/ring-a.mjs";
import * as plain from "./files/ring-b.mjs";
import old from "./files/old.cjs";
import built from "./files/built.cjs";
import { load } from "./files/loads.cjs";

console.log(late, new Late().value, sum(), after, ring, old, built);
counter.add();
console.log(counted.count, counter.count, Object.keys(counted), "toString" in counted, plain[["valueOf"].join()]);
console.log(load("./unnamed.cjs"));
await import("./files/optional.mjs").catch(error => console.log(error.code));

console.log(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).name);
for (const name of readdirSync(new URL("./files/plugins", import.meta.url)).sort())
  console.log((await import("./files/plugins/" + name)).default);

const hiddenImport = new Function("name", "return import(name)");
console.log((await hiddenImport("./files/hidden.mjs")).default);
const language = process.argv[2] ?? "en";
console.log((await import(`./files/locales/${language}.json`, { with: { type: "json" } })).default);
