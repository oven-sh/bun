console.log("OWNER RAN");
Object.defineProperty(exports, "make", {
  enumerable: true,
  get: function () {
    return held;
  },
});
const held = function () {
  return 7;
};
