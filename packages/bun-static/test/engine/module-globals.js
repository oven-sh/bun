import vm from "node:vm";

globalThis.count = 0;
for (const options of [{}, { context: vm.createContext({ count: 5 }) }]) {
  const made = new vm.SourceTextModule("count += 1;", options);
  await made.link(() => {});
  await made.evaluate();
  console.log(globalThis.count, options.context?.count);
}
