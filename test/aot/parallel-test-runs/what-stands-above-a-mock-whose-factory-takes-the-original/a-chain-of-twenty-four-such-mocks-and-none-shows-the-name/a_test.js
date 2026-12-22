import { test, vi } from "bun:test";
test("a chain of such mocks", async () => {
  vi.doMock("./s1.mjs", async original => {
    await original();
    return { f1: -1 };
  });
  vi.doMock("./s2.mjs", async original => {
    await original();
    return { f2: -2 };
  });
  vi.doMock("./s3.mjs", async original => {
    await original();
    return { f3: -3 };
  });
  vi.doMock("./s4.mjs", async original => {
    await original();
    return { f4: -4 };
  });
  vi.doMock("./s5.mjs", async original => {
    await original();
    return { f5: -5 };
  });
  vi.doMock("./s6.mjs", async original => {
    await original();
    return { f6: -6 };
  });
  vi.doMock("./s7.mjs", async original => {
    await original();
    return { f7: -7 };
  });
  vi.doMock("./s8.mjs", async original => {
    await original();
    return { f8: -8 };
  });
  vi.doMock("./s9.mjs", async original => {
    await original();
    return { f9: -9 };
  });
  vi.doMock("./s10.mjs", async original => {
    await original();
    return { f10: -10 };
  });
  vi.doMock("./s11.mjs", async original => {
    await original();
    return { f11: -11 };
  });
  vi.doMock("./s12.mjs", async original => {
    await original();
    return { f12: -12 };
  });
  vi.doMock("./s13.mjs", async original => {
    await original();
    return { f13: -13 };
  });
  vi.doMock("./s14.mjs", async original => {
    await original();
    return { f14: -14 };
  });
  vi.doMock("./s15.mjs", async original => {
    await original();
    return { f15: -15 };
  });
  vi.doMock("./s16.mjs", async original => {
    await original();
    return { f16: -16 };
  });
  vi.doMock("./s17.mjs", async original => {
    await original();
    return { f17: -17 };
  });
  vi.doMock("./s18.mjs", async original => {
    await original();
    return { f18: -18 };
  });
  vi.doMock("./s19.mjs", async original => {
    await original();
    return { f19: -19 };
  });
  vi.doMock("./s20.mjs", async original => {
    await original();
    return { f20: -20 };
  });
  vi.doMock("./s21.mjs", async original => {
    await original();
    return { f21: -21 };
  });
  vi.doMock("./s22.mjs", async original => {
    await original();
    return { f22: -22 };
  });
  vi.doMock("./s23.mjs", async original => {
    await original();
    return { f23: -23 };
  });
  vi.doMock("./shapes.mjs", async original => {
    await original();
    return { square: 3 };
  });
  console.log("SAID", (await import("./user.mjs")).look());
  const all = await import("./outer.mjs"),
    key = process.argv.length > 90 ? "none" : "round";
  let sum = 0;
  for (let i = 0; i < 100; i++) sum += all[key];
  console.log("SAID sum", sum);
});
