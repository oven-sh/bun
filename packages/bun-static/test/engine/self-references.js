// An iterator that its own step finishes, a stack that cannot be made, a constructor that sees the iterator read, and a function that awaits itself.
let reads = 0;
const steps = [].values.call({
  0: "a",
  get length() {
    return ++reads === 1 ? (steps.next(), 2) : reads === 2 ? 0 : 2;
  },
});
console.log(steps.next(), steps.next());

const error = new Error();
error.message = Symbol();
for (let n = 0; n < 2; n++)
  try {
    console.log(typeof error.stack);
  } catch (thrown) {
    console.log(thrown.name);
  }

const iterator = {
  get next() {
    return (console.log("next"), () => ({ done: true }));
  },
};
function Collection() {
  console.log("construct");
}
Array.fromAsync.call(Collection, { [Symbol.asyncIterator]: () => iterator });

async function leaf() {
  await 0;
  await 0;
  console.log(new Error().stack.split("waitsForItself").length);
}
async function waitsForItself() {
  await 0;
  await Promise.all([leaf(), itself]);
}
const itself = waitsForItself();
