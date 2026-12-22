console.log("OWNER RAN");
Object.defineProperty(exports, "make", {
  enumerable: true,
  get: function () {
    return held;
  },
});
let held = function () {
  return 7;
};
