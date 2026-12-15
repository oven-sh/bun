const list = require("./list.json");
console.log("reader", Array.isArray(list), Object.keys(list).join());
list.push(3);
globalThis.required = list;
