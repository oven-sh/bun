// The module imports a name of the file.
await import("./importer.mjs").catch(error => console.log("main", error.name));
