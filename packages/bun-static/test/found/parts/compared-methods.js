// Libraries compare a method with the built-in one, to tell whether an object has its own.
const ofEngine = text => new Function(`/* bun:jsc */ return ${text}`)();
const [plain, list, map, error, promise, pattern, view] = [
  "{ a() {} }",
  "[1, 2]",
  "new Map([[1, 2]])",
  "new Error('a')",
  "Promise.resolve(1)",
  "/a/",
  "new BigInt64Array(1)",
].map(ofEngine);
const objectToString = Object.prototype.toString;
const method = plain.valueOf;
const patternExec = RegExp.prototype.exec;
console.log(plain.toString === objectToString, method === {}.valueOf, plain.toString(), plain.valueOf() === plain);
console.log(list.hasOwnProperty !== Object.prototype.hasOwnProperty, list.hasOwnProperty(1));
console.log(list[Symbol.iterator] === Array.prototype[Symbol.iterator], [...list], list.values().next().value);
console.log(Array.prototype.map == list.map, list.map(x => x + 1).join());
console.log(map[Symbol.iterator] === Map.prototype[Symbol.iterator], [...map].join());
console.log(
  error.toString === Error.prototype.toString,
  `${error}`,
  patternExec === pattern.exec,
  pattern.exec("ba").index,
);
console.log(view.toString === Array.prototype.toString, view.fill === BigInt64Array.prototype.fill, `${view.fill(1n)}`);
console.log(plain.a.apply === Function.prototype.apply, plain.a.apply(plain, []));
promise.then(x => console.log(x, promise.then === Promise.prototype.then));
