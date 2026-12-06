// The module imports the namespace of the file, and a tick requires it.
// Reference: bun build --compile
await import("./importer.mjs").catch(error => console.log("main", error.name));
