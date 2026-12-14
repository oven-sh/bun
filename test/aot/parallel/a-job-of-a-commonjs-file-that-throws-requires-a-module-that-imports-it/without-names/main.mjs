// The module imports the file alone.
// Reference: bun build --compile
await import("./importer.mjs").catch(error => console.log("main", error.name));
