let last = -1;
let taken = 0;
exports.failAt = step => {
  last = step;
};
exports.at = step => {
  taken++;
  if (step === last) throw new Error(`step ${step}`);
};
exports.taken = () => taken;
