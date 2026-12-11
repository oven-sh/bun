// One module imports a name of the file, and the module that is required imports its namespace.
// Reference: bun build --compile
await import("./named.mjs").catch(error => console.log("main", error.name));
await import("./importer.mjs").catch(error => console.log("main", error.name));
