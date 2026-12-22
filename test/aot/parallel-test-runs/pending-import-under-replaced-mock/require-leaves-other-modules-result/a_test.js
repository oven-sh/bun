import { test, vi } from "bun:test";
test("t", async () => {
  let calls = 0;
  const word = (load, name) =>
    Promise.resolve(load).then(
      it => String(it[name]),
      error => error.constructor.name + ": " + error.message.slice(0, 40),
    );
  const bounded = said =>
    Promise.race([
      said,
      Promise.resolve()
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(
          () => 0,
          () => 0,
        )
        .then(() => "still waiting"),
    ]);
  const asked = name => {
    try {
      return require(name);
    } catch (error) {
      return Promise.reject(error);
    }
  };
  const answerM = Promise.withResolvers(),
    calledM = Promise.withResolvers();
  vi.doMock("./m.js", () => {
    calledM.resolve();
    return answerM.promise;
  });
  const answerN = Promise.withResolvers(),
    calledN = Promise.withResolvers();
  vi.doMock("./n.js", () => {
    calledN.resolve();
    return answerN.promise;
  });
  const first = word(import("./m.js"), "x"),
    beside = word(import("./usesn.js"), "seen");
  await calledM.promise;
  await calledN.promise;
  vi.doMock("./m.js", () => {
    calls++;
    return { x: "new m" };
  });
  vi.doMock("./n.js", () => {
    calls++;
    return { x: "new n" };
  });
  const go = () => asked("./m.js");
  const second = word(
    answerM.promise
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(
        () => 0,
        () => 0,
      )
      .then(go, go),
    "x",
  );
  answerM.resolve({ x: "old m" });
  answerN.resolve({ x: "old n" });
  console.log(
    "SAID 12",
    await bounded(first),
    "|",
    await bounded(second),
    "|",
    await bounded(beside),
    "|",
    await bounded(word(import("./n.js"), "x")),
    calls,
    globalThis.ran ?? "-",
  );
});
