// The module imports another one, and that imports a name of the file to export it.
try {
  await import("./entry.mjs");
} catch (error) {
  console.log("main", error.name);
}
