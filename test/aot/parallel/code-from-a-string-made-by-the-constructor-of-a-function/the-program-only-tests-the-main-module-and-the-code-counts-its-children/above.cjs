const part = require("./part.cjs");
exports.twice = function (x) {
  return part.add(x) * 2;
};
