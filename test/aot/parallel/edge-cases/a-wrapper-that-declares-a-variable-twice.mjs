var wrap = (fn, res, done) => () => {
  var a = 1;
  var a;
  if (a) return 7;
  if (!done) {
    done = 1;
    res = fn();
  }
  return res;
};
var init = wrap(() => {
  console.log("ran");
});
console.log(init());
