// The module is in a cycle of imports that is loaded through another module.
await import("./first.mjs").catch(error => console.log("main", error.name));
