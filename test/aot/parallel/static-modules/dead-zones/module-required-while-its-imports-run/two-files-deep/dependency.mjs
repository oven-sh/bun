try {
  console.log("two-files-deep:", require("./importer.mjs").read());
} catch (error) {
  console.log("two-files-deep:", error.constructor.name);
}
export {};
