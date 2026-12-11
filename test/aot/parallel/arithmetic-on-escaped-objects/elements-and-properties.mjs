// A speculative body reads only what needs no other code. Holes, getters, proxies and odd positions are left to the ordinary body.
// STATISTIC: ReadsThatLeaveCopies >= 2
// The compiler cannot tell which function this is, so what it is handed escapes.
const unseen = name => Reflect[process.argv[9] ?? name];
let log = "";
function project(vector, axis, options) {
  return (vector[axis] - vector[(axis + 1) % 3]) * options.scale - vector[axis] * options.shift;
}
const watched = target => new Proxy(target, { get: (target, key) => ((log += key), target[key]) });
const withGetter = (target, key) => Object.defineProperty(target, key, { get: () => ((log += "g"), 7) });
const parsed = () => JSON.parse(process.argv[9] ?? '{"scale":1.5,"shift":2}');
const others = {
  vector: [
    [1, 2, 3],
    [1.5, , 3.5],
    [1.5],
    ["1", 2.5, null],
    new Float32Array([1, 2, 3]),
    "123",
    watched([1, 2, 3]),
    withGetter([1, 2, 3], 1),
    Object.setPrototypeOf([1.5, , 3.5], withGetter([], 1)),
    null,
  ],
  axis: [-0, -1, 0.5, 3, 2 ** 32, NaN, "1", "length", undefined],
  options: [{}, watched(parsed()), withGetter(parsed(), "sh" + (process.argv[9] ?? "ift")), Object.create(parsed()), 5, null],
};
for (const key in others) {
  for (const other of others[key]) {
    for (let axis = 0; axis < 3; axis++) {
      const operands = { vector: [1.5, 2.5, 3.5], axis, options: parsed() };
      unseen("set")(operands, key, other);
      log = "";
      try {
        console.log(key, project(operands.vector, operands.axis, operands.options), log);
      } catch (error) {
        console.log(key, error.name, log);
      }
    }
  }
}
unseen("ownKeys")(project);
