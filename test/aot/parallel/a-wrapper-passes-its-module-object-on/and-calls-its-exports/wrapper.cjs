(function (m) {
  m.exports = function () {
    this.parent.children[0].exports.count = 7;
  };
  m.exports();
})(module);
