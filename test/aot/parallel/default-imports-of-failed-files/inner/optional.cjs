try {
  exports.value = require("./middle.cjs").value;
} catch (e) {
  exports.value = e.message;
}
