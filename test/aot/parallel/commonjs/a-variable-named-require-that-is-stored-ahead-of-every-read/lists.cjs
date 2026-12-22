var list = [1];
var require = list[0];
exports.view = function view(helper) {
  return helper(require);
};
