globalThis.lazy = {
  get index() {
    return require("./index.cjs");
  },
};
