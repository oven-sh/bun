exports.add = function first(a, b) {
  return (a + b) | 0;
};
exports.low = a => a & 15;
exports.add = function second(a, b) {
  return (a - b) | 0;
};
