// Both CommonJS files get the same object from require(), and the import between them gets it too.
require("./app.mjs");
const list = require("./list.json");
console.log("main", JSON.stringify(list.default ?? list));
