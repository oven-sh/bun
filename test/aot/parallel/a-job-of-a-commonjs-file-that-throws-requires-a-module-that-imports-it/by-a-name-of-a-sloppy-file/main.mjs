// The module imports a name of the file, which is not strict.
await import("./importer.mjs").catch(error => console.log("main", error.name));
