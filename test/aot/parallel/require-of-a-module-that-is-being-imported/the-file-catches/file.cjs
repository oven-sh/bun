try {
  console.log("file requires", require("./leaf.mjs").leaf);
} catch (error) {
  console.log("caught:", error.message);
}
