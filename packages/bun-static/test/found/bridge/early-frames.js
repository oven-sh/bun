// The engine turns the frames of an error into text once one of its functions has died.
const run = code => (0, eval)("/* bun:jsc */ " + code + ";".repeat(process.argv.length));
const MADE = "(function gone() { const error = new Error('made'); return error; })()";
const THROWN = "(function gone() { throw new TypeError('thrown'); })()";
const CAPTURED =
  "(function gone() { const error = new Error('captured'); Error.captureStackTrace(error); return error; })()";
const COLLECTED = `{ const all = Array.from({ length: 9 }, () => ${MADE}); Bun.gc(true); all[0]; }`;

function inner(code) {
  try {
    return run(code);
  } catch (error) {
    return error;
  }
}
function outer(code) {
  const errors = [];
  for (let n = 0; n < 9; n++) errors.push(inner(code));
  return errors;
}
const stackInEngine = run("error => error.stack");
const groups = [MADE, THROWN, CAPTURED, COLLECTED].map(outer);
for (let n = 0; n < 3; n++) (outer(MADE), Bun.gc(true));
for (const errors of groups) {
  const stacks = errors.map((error, n) => (n & 1 ? error.stack : stackInEngine(error)));
  console.log([...new Set(stacks.map(stack => stack.match(/^.*|(?<=at )(gone|inner|outer)\b|-engine/g).join()))]);
}
