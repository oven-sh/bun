// A name that only a later graph imports is taken as the program has left it.
import "./patch.cjs";
console.log((await import("./reader.mjs")).describe());
