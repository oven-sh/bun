// The module imports another one, and that exports a name of the file.
try {
  await import("./entry.mjs");
} catch (error) {
  console.log("main", error.name);
}
