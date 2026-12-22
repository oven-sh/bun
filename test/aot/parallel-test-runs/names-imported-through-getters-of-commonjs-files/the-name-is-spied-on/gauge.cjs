exports.name = function () {
  return "old";
};
exports.swap = function () {
  exports.name = function () {
    return "new";
  };
};
