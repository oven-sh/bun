try {
  console.log(
    "import-meta-require-of-a-name-put-together:",
    import.meta.require(["./importer", "mjs"].join(".")).read(),
  );
} catch (error) {
  console.log("import-meta-require-of-a-name-put-together:", error.constructor.name);
}
export {};
