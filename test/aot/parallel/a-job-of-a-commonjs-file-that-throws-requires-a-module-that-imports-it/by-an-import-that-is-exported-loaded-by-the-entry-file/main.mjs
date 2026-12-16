// The module imports another one, and that imports a name of the file to export it.
import "./first.mjs";
try {
  const importer = await import("./importer.mjs");
  console.log("main", typeof importer);
} catch (error) {
  console.log("main", error.name);
}
