exports.v = 1;
try {
  console.log("required", require("./reads.mjs").v);
} catch (error) {
  console.log(error.code ?? error.message);
}
