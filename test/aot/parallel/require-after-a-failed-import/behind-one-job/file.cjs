Promise.resolve()
  .then(() => {
    try {
      require("./middle.mjs");
    } catch (error) {
      console.log("middle", error.name, error.message);
    }
  });
