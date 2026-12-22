import { test, vi, afterAll } from "bun:test";
const log = [];
const said = load =>
  Promise.resolve(load).then(
    it => String(it.a),
    error => error.message.slice(0, 30),
  );
afterAll(() => console.log("SAID", log.join()));
test("t", async () => {
  const gates = {},
    calls = {},
    loads = {};
  gates.one = Promise.withResolvers();
  calls.one = Promise.withResolvers();
  vi.doMock("./x.js", () => {
    calls.one.resolve();
    return gates.one.promise.then(() => ({ a: "value one" }));
  });
  loads.one = said(import("./x.js"));
  await calls.one.promise;
  gates.two = Promise.withResolvers();
  calls.two = Promise.withResolvers();
  vi.doMock("./x.js", () => {
    calls.two.resolve();
    return gates.two.promise.then(() => ({ a: "value two" }));
  });
  loads.two = said(import("./x.js"));
  await calls.two.promise;
  vi.doUnmock("./x.js");
  gates.one.resolve();
  log.push("one " + (await loads.one));
  vi.doUnmock("./x.js");
  log.push("by a call " + (await said(import("./x.js"))));
  gates.two.resolve();
  log.push("two " + (await loads.two));
  log.push("last " + (await said(import("./x.js"))));
});
