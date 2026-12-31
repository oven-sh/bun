// An object that the compiler knows nothing about leads to the Function constructor, and nothing else in the program evaluates text: the call throws an EvalError in an executable, and evaluates the text in `bun <file>`.
const made = JSON.parse(Buffer.from('{"a":1}').toString());
let outcome;
try {
  outcome = made.constructor.constructor(Buffer.from("return 2").toString())();
} catch (error) {
  outcome = error instanceof EvalError && /call/i.test(error.message) ? 2 : error;
}
console.log(outcome);
