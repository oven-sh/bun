console.log(
  "imported-late.cjs",
  (function () {
    return typeof this;
  })(),
);
