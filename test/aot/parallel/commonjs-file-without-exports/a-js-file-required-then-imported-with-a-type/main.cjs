require("./file.js");
import("./file.js", { with: { type: "js" } }).then(() => console.log("runs", globalThis.runs));
