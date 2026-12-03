await import("./root.mjs").then(
  () => console.log("loaded"),
  error => console.log(error.code ?? error.message),
);
