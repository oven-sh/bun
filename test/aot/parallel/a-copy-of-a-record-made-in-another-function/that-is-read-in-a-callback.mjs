var flag = 1;
const say = f => {
  let r;
  try {
    f();
  } catch {}
  console.log();
};
var hx1 = (() => {
  var p = flag
    ? {
        other() {
          return A;
        },
      }
    : {};
  var A = {};
  return p;
})();
say(() => ({ ...hx1 }).of);
