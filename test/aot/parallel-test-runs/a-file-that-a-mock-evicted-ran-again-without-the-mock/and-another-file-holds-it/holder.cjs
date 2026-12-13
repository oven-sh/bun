const shop = require("./shop.cjs");
globalThis.holders = (globalThis.holders ?? 0) + 1;
exports.run = globalThis.holders + "/" + shop.run;
exports.ask = () => shop.ask();
