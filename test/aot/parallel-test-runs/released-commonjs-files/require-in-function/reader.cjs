exports.read = () => {
  const gauge = require("./gauge.cjs");
  return [gauge.word, gauge.bump()].join();
};
exports.space = null;
