// @bun @bun-cjs
(function(exports, require, module, __filename, __dirname) {this.first = 1;
const count = arguments.length;
const read = () => require("node:path").basename(__filename);
module.exports = { count, read, own: typeof this };
})
