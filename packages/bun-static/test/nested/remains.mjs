// The collections leave remains for these parameters, which takes memory. There is no engine whose collection would follow.
const gate = Promise.withResolvers();
new FinalizationRegistry(() => {}).register(gate, process.argv.length);
const shared = Array.from({ length: 4000 }, () => ({}));
let count = 0;
async function wait(idle) {
  count += idle.list.length - 40;
  await gate.promise;
  count++;
}
for (let n = 0; n < +process.argv[2]; n++)
  wait({ list: shared.slice(n % 3000, (n % 3000) + 40), more: new Array(900).fill(n) });
gate.resolve();
await gate.promise;
console.log(count, shared.length);
