require("./plain.cjs");
import("./module.mjs").then(() => console.log("runs", globalThis.runs));
