console.log(
  "module-package/calls-require.cjs",
  typeof require,
  (function () {
    return typeof this;
  })(),
);
