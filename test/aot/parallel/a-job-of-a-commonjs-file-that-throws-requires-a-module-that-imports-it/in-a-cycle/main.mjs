// The module that imports the file is in a cycle of imports.
await import("./importer.mjs").catch(error => console.log("main", error.name));
