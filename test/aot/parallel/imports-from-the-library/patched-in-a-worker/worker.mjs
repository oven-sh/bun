import "./patch.cjs";
postMessage((await import("./reader.mjs")).describe());
