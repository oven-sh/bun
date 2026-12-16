import vm from "node:vm";
class Heir extends vm.SyntheticModule {}
const errored = new vm.SyntheticModule([], () => {
  throw new RangeError("errored");
});
await errored.link(() => {});
await errored.evaluate().catch(() => {});
const answers = {
  "a SyntheticModule": new vm.SyntheticModule([], () => {}, { identifier: "synthetic" }),
  "a SourceTextModule": new vm.SourceTextModule("1", { identifier: "text" }),
  "an heir": new Heir([], () => {}, { identifier: "heir" }),
  "a promise": Promise.resolve(new vm.SyntheticModule([], () => {}, { identifier: "promised" })),
  "a module that failed": errored,
  "an object": { identifier: "no module", status: "unlinked" },
  "a proxy": new Proxy(new vm.SyntheticModule([], () => {}), {}),
  "nothing": undefined,
};
for (const [name, answer] of Object.entries(answers)) {
  const script = new vm.Script('import.source("x")', { importModuleDynamically: () => answer });
  try {
    console.log(name, await script.runInThisContext());
  } catch (error) {
    console.log(name, error?.name, error?.code, error?.message);
  }
}
