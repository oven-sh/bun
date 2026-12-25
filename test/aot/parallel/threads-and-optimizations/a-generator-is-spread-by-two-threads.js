// One thread at a time runs the generator. The other gets the TypeError of a generator that is running.
// Env: BUN_JSC_useJSThreads=1
function* count() {
  for (let i = 0; i < 100; i++) yield { value: i };
}
let generator = count();
let stop = false;
let turns = 0;

function isWrong() {
  try {
    let last = -1;
    for (const { value } of [...generator]) {
      if (!(value > last)) return true;
      last = value;
    }
    return false;
  } catch (error) {
    return !(error instanceof TypeError);
  }
}

const other = new Thread(() => {
  let wrong = 0;
  for (; !stop; turns++) wrong += isWrong();
  return wrong;
});

let wrong = 0;
for (let i = 0; i < 5000 || turns < 5000; i++) {
  generator = count();
  wrong += isWrong();
}
stop = true;
console.log(wrong + other.join());
