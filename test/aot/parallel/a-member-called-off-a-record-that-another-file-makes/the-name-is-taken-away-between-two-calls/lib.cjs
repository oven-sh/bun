exports.add = function (a, b) {
  return (a + b) | 0;
};
exports.low = a => a & 15;
exports.rate = 3;
