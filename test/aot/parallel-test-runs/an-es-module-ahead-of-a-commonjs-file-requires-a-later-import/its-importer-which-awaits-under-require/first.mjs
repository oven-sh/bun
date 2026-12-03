try {
  require("./above.mjs");
} catch (error) {
  console.log("caught", error.code ?? error.message);
}
export {};
