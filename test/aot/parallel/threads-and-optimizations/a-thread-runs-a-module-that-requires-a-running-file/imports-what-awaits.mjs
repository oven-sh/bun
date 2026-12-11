import "./only-awaits.mjs";
const { get } = require("./second.cjs");
console.log("behind an import that awaits:", get?.());
