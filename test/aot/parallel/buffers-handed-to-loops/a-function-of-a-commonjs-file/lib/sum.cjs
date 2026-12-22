exports.sum = function (tag, x) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i];
  return s;
};
