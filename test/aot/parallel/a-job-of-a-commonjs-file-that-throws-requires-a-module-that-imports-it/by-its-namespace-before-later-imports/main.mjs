// The module imports the namespace of the file, and the module that imports it imports two more.
// Reference: bun build --compile
await import("./entry.mjs").catch(error => console.log("main", error.name));
