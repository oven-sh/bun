exports.hidden = function () {
  return "hidden ran";
};
const box = { load: require };
console.log(box.load("asked"));
