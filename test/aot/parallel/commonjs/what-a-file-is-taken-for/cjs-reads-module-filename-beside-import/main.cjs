console.log(typeof module.filename, typeof import.meta.url);
console.log(
  (function () {
    return typeof this;
  })(),
  (() => {
    try {
      Object.freeze({ a: 1 }).a = 2;
      return "stored in silence";
    } catch (error) {
      return error.constructor.name;
    }
  })(),
);
