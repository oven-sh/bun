console.log("quote runs");
exports.text = () => {
  const rate = require("./rate.cjs");
  return `quote over ${rate.kind} ${rate.run}`;
};
