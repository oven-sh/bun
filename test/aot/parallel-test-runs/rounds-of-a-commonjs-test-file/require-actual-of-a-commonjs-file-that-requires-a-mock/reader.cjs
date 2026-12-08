const { books } = require("./shelf.cjs");
console.log("reader runs");
exports.first = () => books()[0];
