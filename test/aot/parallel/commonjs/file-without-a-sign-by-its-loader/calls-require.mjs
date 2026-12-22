console.log(
  "calls-require.mjs",
  typeof require,
  (function () {
    return typeof this;
  })(),
);
