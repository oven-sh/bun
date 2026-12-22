import { test, vi, afterAll } from "bun:test";
const log = [];
const said = load =>
  Promise.resolve(load).then(
    it => String(it.a),
    error => error.message.slice(0, 30),
  );
const asked = name => {
  try {
    return String(require(name).a);
  } catch (error) {
    return error.message.slice(0, 30);
  }
};
const jobs = async n => {
  for (let job = 0; job < n; job++) await 0;
};
afterAll(() => console.log("SAID", log.join(), "ran", globalThis.ran ?? 0));
test("t", async () => {
  const gates = {},
    calls = {},
    loads = {};
  gates.one = Promise.withResolvers();
  calls.one = Promise.withResolvers();
  vi.doMock("./x.js", () => {
    calls.one.resolve();
    return gates.one.promise.then(() => {
      throw new Error("late one");
    });
  });
  loads.one = said(import("./x.js"));
  await calls.one.promise;
  gates.two = Promise.withResolvers();
  calls.two = Promise.withResolvers();
  vi.doMock("./x.js", () => {
    calls.two.resolve();
    return gates.two.promise.then(() => {
      throw new Error("late two");
    });
  });
  loads.two = said(import("./x.js"));
  await calls.two.promise;
  vi.doUnmock("./x.js");
  log.push("by a call " + (await said(import("./x.js"))));
  gates.two.resolve();
  gates.one.resolve();
  log.push("one " + (await loads.one));
  log.push("two " + (await loads.two));
  log.push("last " + (await said(import("./x.js"))));
  log.push("again " + (await said(import("./x.js"))));
  log.push("required " + asked("./x.js"));
});
