globalThis.loadModule = () => require("./module.mjs");
try {
  require("./plain.cjs");
} catch (error) {
  console.log("caught", error.message);
}
import("./plain.cjs").then(() => console.log("runs", globalThis.runs));
