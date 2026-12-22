try {
  exports.value = require("./fine.cjs").value;
} catch (e) {
  exports.value = e.message;
}
