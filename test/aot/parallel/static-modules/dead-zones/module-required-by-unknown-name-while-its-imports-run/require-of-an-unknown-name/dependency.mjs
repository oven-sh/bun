try {
  console.log("require-of-an-unknown-name:", require(process.env.NAME_OF_NO_FILE ?? "./importer.mjs").read());
} catch (error) {
  console.log("require-of-an-unknown-name:", error.constructor.name);
}
export {};
