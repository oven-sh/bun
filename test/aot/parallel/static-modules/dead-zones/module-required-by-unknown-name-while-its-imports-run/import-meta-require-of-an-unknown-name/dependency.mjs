try {
  console.log(
    "import-meta-require-of-an-unknown-name:",
    import.meta.require(process.env.NAME_OF_NO_FILE ?? "./importer.mjs").read(),
  );
} catch (error) {
  console.log("import-meta-require-of-an-unknown-name:", error.constructor.name);
}
export {};
