try {
  console.log("require-of-a-name:", require("./importer.mjs").read());
} catch (error) {
  console.log("require-of-a-name:", error.constructor.name);
}
export {};
