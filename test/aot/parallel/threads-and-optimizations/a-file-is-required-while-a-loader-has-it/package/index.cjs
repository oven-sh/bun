// What a package loads is shared.
exports.loadId = () => {
  const { id } = require("../file.cjs");
  return id;
};
