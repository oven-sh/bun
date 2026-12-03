// The module imports the namespace of the file.
// Reference: bun build --compile
await import("./importer.mjs").catch(error => console.log("main", error.name));
