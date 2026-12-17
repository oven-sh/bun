// The module imports another one, and that exports a name of the file.
import "./first.mjs";
try {
  const importer = await import("./importer.mjs");
  console.log("main", typeof importer);
} catch (error) {
  console.log("main", error.name);
}
