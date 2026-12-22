// The method says that an argument is missing, not that `undefined` is of the wrong type.
const sink = new Bun.ArrayBufferSink();
try {
  console.log(Bun.ArrayBufferSink.prototype.write.call(sink));
} catch (error) {
  console.log(error.code, error.message);
}
