import { describe, it, test } from "node:test";

await test("test of an imported module", () => {
  console.log("> test of an imported module");
});

await describe("suite of an imported module", () => {
  it("test in a suite of an imported module", () => {
    console.log("> test in a suite of an imported module");
  });
});

function declare(name) {
  return test(name, t => {
    console.log(`> ${t.fullName}`);
  });
}

await declare("test that a function of an imported module declares");
