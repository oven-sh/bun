var list = [1];
var module = list[0];
exports.view = function view(helper) {
  return helper(module);
};
