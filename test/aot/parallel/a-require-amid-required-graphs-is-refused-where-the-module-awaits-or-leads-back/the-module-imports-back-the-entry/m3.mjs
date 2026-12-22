globalThis.L ??= (process.on("exit", code => console.log("ORDER " + globalThis.L.join(" ") + " | exit " + code)), []);
globalThis.D ??= ns =>
  Object.keys(ns)
    .filter(k => k !== "default" && k !== "module.exports" && k !== "__esModule")
    .sort()
    .map(k => {
      try {
        return k + "=" + String(ns[k]);
      } catch (e) {
        return k + "=!" + e.name;
      }
    })
    .join();
import r4 from "./m4.cjs";
import * as n5 from "./m5.mjs";
L.push("m3");
export const t3 = "m3";
