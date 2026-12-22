const attempt = f => {
  try {
    console.log(f());
  } catch (error) {
    console.log(error.name, error.message);
  }
};
const original = Error.prepareStackTrace;
console.log(original.name, original.length, Object.keys(Error));
Error.prepareStackTrace = (error, sites) => "chained " + original(error, sites);
attempt(() => new RangeError("of " + process.argv.length).stack.split("\n")[0]);
attempt(() => original({ name: "Plain", message: "object" }, [{ toString: () => "a site" }]));
attempt(() => original(1, []));

Error.prepareStackTrace = error => error.stack.split("\n")[0];
const get = () => {
  throw new RangeError("from name");
};
attempt(() => Object.defineProperty(new Error("message"), "name", { get }).stack);

Error.prepareStackTrace = original;
function first() {
  return [new Error("first")];
}
function second() {
  return [new Error("second")];
}
attempt(() => {
  const [source, destination] = [...first(), ...second()];
  Error.appendStackTrace(source, destination);
  return destination.stack.match(/(?<=at )(first|second)/g);
});
