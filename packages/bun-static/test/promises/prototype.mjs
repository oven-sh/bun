// A promise that becomes a prototype keeps its state and its reactions.
function Heir(x) {
  this.x = x;
  this.y = 1;
}
function main(n) {
  const { promise, resolve } = Promise.withResolvers();
  const { then } = promise;
  promise.then(value => console.log("first", value));
  Heir.prototype = Object.setPrototypeOf(promise, Object.prototype);
  promise.extra = new Heir(n);
  then.call(promise, value => console.log("second", value));
  resolve(n);
}
main(process.argv.length);
