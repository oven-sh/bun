(function (module) {
  if (typeof module !== "object") return;
  module.exports.stage = "first";
  module.exports.replace = () => {
    module.exports = { stage: "second" };
  };
})(typeof module === "undefined" || module);
