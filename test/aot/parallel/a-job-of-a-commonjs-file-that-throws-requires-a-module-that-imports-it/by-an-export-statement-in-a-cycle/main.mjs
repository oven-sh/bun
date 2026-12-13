// The module imports another one, which imports it and exports a name of the file.
try {
  await import("./entry.mjs");
} catch (error) {
  console.log("main", error.name);
}
