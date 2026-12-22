import { test, vi, afterAll } from "bun:test";
const log = [];
const said = load =>
  Promise.resolve(load).then(
    it => String(it.a),
    error => error.name + " " + error.message.slice(0, 24),
  );
afterAll(() => console.log("SAID", log.join()));
test("t", async () => {
  const gates = {},
    calls = {},
    loads = {};
  gates.one = Promise.withResolvers();
  calls.one = Promise.withResolvers();
  vi.doMock("./x.cjs", () => {
    calls.one.resolve();
    return gates.one.promise.then(() => ({ a: "value one" }));
  });
  loads.one = said(import("./x.cjs"));
  await calls.one.promise;
  gates.two = Promise.withResolvers();
  calls.two = Promise.withResolvers();
  vi.doMock("./x.cjs", () => {
    calls.two.resolve();
    return gates.two.promise.then(() => ({ a: "value two" }));
  });
  loads.two = said(import("./x.cjs"));
  await calls.two.promise;
  vi.doUnmock("./x.cjs");
  const behind = async (turns, load) => {
    for (let turn = 0; turn < turns; turn++) await null;
    return said(load());
  };
  gates.one.resolve();
  const joiners = [8, 8, 8, 8, 8].map(turns => behind(turns, () => import("./x.cjs")));
  log.push("one " + (await loads.one));
  gates.two.resolve();
  log.push("two " + (await loads.two));
  log.push("joiners " + (await Promise.all(joiners)).join("|"));
  log.push("last " + (await said(import("./x.cjs"))));
});
