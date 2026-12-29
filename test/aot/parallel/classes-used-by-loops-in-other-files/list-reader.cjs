const Reader = require("./reader.cjs");
module.exports = ListReader;
(ListReader.prototype = Object.create(Reader.prototype)).constructor = ListReader;
function ListReader(list) {
  Reader.call(this, list);
}
