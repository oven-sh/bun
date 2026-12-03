exports.v = 1;
try {
  console.log("got", require("./w.cjs").v);
} catch (error) {
  console.log(error.code ?? error.message);
}
