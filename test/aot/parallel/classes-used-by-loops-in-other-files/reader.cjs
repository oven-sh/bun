module.exports = Reader;
let ListReader;
function Reader(bytes) {
  this.bytes = bytes;
  this.pos = 0;
  this.len = bytes.length;
}
const make = () =>
  function firstCreate(bytes) {
    return (Reader.create = bytes => (Array.isArray(bytes) ? new ListReader(bytes) : new Reader(bytes)))(bytes);
  };
Reader.create = make();
Reader.configure = below => {
  ListReader = below;
};
Reader.prototype.uint32 = function () {
  let value = 0,
    shift = 0,
    byte;
  do {
    byte = this.bytes[this.pos++];
    value |= (byte & 127) << shift;
    shift += 7;
  } while (byte > 127);
  return value >>> 0;
};
