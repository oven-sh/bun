try {
  console.log("import-meta-require-of-a-name:", import.meta.require("./importer.mjs").read());
} catch (error) {
  console.log("import-meta-require-of-a-name:", error.constructor.name);
}
export {};
