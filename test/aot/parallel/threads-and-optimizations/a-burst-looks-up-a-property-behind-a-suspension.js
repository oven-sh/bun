// The object of the lookup is in the saved frame. The burst needs it where it begins and at each pause.
// Env: BUN_JSC_useJSThreads=1
// COUNTER: operationAOTPauseBurst >= 2000
const hide = value => new WeakRef([value]).deref()[process.argv.length ? 0 : "x"];
const options = hide(JSON.parse("{}"));
const list = (globalThis.list = Array.from({ length: 50_000 }, () => 1));

function* generator(options, list) {
  yield 0;
  let sum = 0;
  for (const each of list) sum += each * options.scale;
  yield sum;
}
async function* asyncGenerator(options, list) {
  yield 0;
  let sum = 0;
  for (const each of list) sum += each * options.scale;
  yield sum;
}
async function behindAwait(options, list) {
  await 0;
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += list[i] * options.scale;
  return sum;
}
async function betweenAwaits(options, list) {
  let sum = 0;
  for (let round = 0; round < 2; round++) {
    await 0;
    sum = 0;
    for (const each of list) sum += each * options.scale;
  }
  return sum;
}

const sums = {
  generator: () => [...generator(options, list)][1],
  asyncGenerator: async () => (await Array.fromAsync(asyncGenerator(options, list)))[1],
  behindAwait: () => behindAwait(options, list),
  betweenAwaits: () => betweenAwaits(options, list),
};
for (const [name, sum] of Object.entries(sums)) {
  options.scale = list[0] = 1;
  const state = { rounds: 0 };
  const thread = new Thread(async () => {
    for (let last = list.length; ; state.rounds++) {
      const next = await sum();
      if (!(next >= last && next < 3 * list.length)) return ((state.rounds = Infinity), next);
      last = next;
    }
  });
  while (state.rounds < 20);
  Bun.gc(true);
  options.scale = 3;
  console.log(name, await thread.asyncJoin());
}
