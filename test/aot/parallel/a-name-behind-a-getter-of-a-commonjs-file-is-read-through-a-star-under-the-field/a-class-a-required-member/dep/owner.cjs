console.log("OWNER RAN");
Object.defineProperty(exports, "make", {
  enumerable: true,
  get: function () {
    return Held;
  },
});
class Held {
  static seven() {
    return 7;
  }
}
