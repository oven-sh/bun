function mk() {
  return Object.create(exports);
}
exports.m = () => "e";
console.log(mk().m());
var exports = {
  m() {
    return 1;
  },
};
console.log(mk().m());
