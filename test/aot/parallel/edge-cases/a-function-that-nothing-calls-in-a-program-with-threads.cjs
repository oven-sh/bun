// The first own name of a function is `length`, so nothing calls the two bodies.
// Under: --aot-testing=Threads: what the sharing analysis never reaches is shared, though no object is
var wrap = (body, module) =>
  function () {
    return module || (0, body[Object.getOwnPropertyNames(body)[0]])((module = { exports: {} }).exports, module), module.exports;
  };
var one = wrap(exports => {
  exports.value = 3;
});
var two = wrap((exports, module) => {
  module.exports = Object.assign({}, one());
  module.exports.run = () => module.exports.value;
});
try {
  console.log(Object.getOwnPropertyDescriptor(one(), "value"), two().run());
} catch (error) {
  console.log(error.name);
}
