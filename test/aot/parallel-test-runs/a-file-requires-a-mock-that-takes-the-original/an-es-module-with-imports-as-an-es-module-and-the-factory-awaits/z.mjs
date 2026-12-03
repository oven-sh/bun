try {
  console.log("got", require("./w.mjs").v);
} catch (error) {
  console.log(error.code ?? error.message);
}
export {};
