const { should, test } = await import("vitest");

test("the name loads chai", () => {
  console.log(should());
});
