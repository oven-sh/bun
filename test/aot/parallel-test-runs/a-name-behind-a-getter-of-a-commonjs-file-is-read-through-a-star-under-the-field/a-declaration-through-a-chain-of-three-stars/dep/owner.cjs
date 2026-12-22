console.log("OWNER RAN");
Object.defineProperty(exports, "make", {
  enumerable: true,
  get: function () {
    return held;
  },
});
function held() {
  return 7;
}
