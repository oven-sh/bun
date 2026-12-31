// Error.captureStackTrace(target) throws what V8 throws where `stack` cannot be defined on the target, and leaves the target as it was.
class Point {
  x = 1;
}
class Failure extends Error {}

const targets = {
  "frozen object": Object.freeze({ a: 1 }),
  "sealed instance": Object.seal(new Point()),
  "object without extensions": Object.preventExtensions({}),
  "frozen function": Object.freeze(() => 1),
  "frozen array": Object.freeze([1]),
  "frozen error": Object.freeze(new Failure("x")),
  "object with a fixed stack": Object.defineProperty({}, "stack", { value: 1 }),
  "function with a fixed stack": Object.defineProperty(function () {}, "stack", { value: 1 }),
  "object": {},
  "instance": new Point(),
  "function": () => 1,
  "object with a stack": { stack: 1 },
};

const outcomes = [];
for (const [name, target] of Object.entries(targets)) {
  const before = Object.getOwnPropertyNames(target).join();
  let outcome;
  try {
    Error.captureStackTrace(target);
    Error.captureStackTrace(target);
    outcome = typeof target.stack;
  } catch (error) {
    outcome = `${error.name}: ${error.message}, ${before === Object.getOwnPropertyNames(target).join()}`;
  }
  console.log(`${name}: ${outcome}`);
  outcomes.push(outcome);
}

const expected = [
  ...Array(6).fill("TypeError: Cannot define property stack, object is not extensible, true"),
  ...Array(2).fill("TypeError: Cannot redefine property: stack, true"),
  ...Array(4).fill("string"),
];
if (outcomes.join("\n") !== expected.join("\n")) process.exit(1);
