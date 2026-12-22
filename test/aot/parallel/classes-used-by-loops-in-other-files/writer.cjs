module.exports = Writer;
function Writer() {
  this.bytes = [];
  this.pos = 0;
}
Object.defineProperty(Writer.prototype, "len", {
  get() {
    return this.bytes.length * 2;
  },
});
Writer.prototype.uint32 = function (value) {
  this.bytes.push(value & 127);
  this.pos++;
  return this;
};
