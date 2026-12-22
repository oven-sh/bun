console.log("OWNER RAN");
Object.defineProperty(exports, "make", {
  enumerable: true,
  get: function () {
    return held;
  },
});
var held = function () {
  return 7;
};
