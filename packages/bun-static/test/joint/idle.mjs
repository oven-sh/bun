// Old and young frames wait with idle parameters, while one collection starts another.
import vm from "node:vm";

const box = vm.runInThisContext(`(value => ({ value }))${" ".repeat(process.argv.length)}`);
const gate = Promise.withResolvers();
const [shared, table, kept] = [[{}, {}], new FinalizationRegistry(() => {}), []];
let count = 0;
async function wait(idle) {
  count += idle.list.length - 2;
  await gate.promise;
  count++;
}
for (let n = 0; n < 2000; n++) {
  if (n % 50 === 0) (table.register(box(shared), n), await new Promise(resolve => setImmediate(resolve)));
  wait((kept[n % 200] = { list: [...shared], n }));
  wait({ list: [...shared], n });
}
gate.resolve();
await gate.promise;
console.log(count);
