try {
  console.log("require-of-a-name-put-together:", require(["./importer", "mjs"].join(".")).read());
} catch (error) {
  console.log("require-of-a-name-put-together:", error.constructor.name);
}
export {};
