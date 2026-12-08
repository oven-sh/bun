// The module imports a name of the file, and a tick requires it.
await import("./importer.mjs").catch(error => console.log("main", error.name));
