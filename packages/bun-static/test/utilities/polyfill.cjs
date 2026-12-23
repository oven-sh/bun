// It needs no engine.
const { parse } = JSON;
JSON.parse = function lenient(text) {
  return parse(text || "null");
};
// The loader has to be there at run time.
console.log(typeof Object.keys(require.cache));
module.exports = JSON;
