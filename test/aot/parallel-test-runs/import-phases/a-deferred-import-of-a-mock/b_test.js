import { test } from "bun:test";

test("the mock has ended", async () => {
  const value = import.defer("./lazy.js").then(lazy => lazy.value);
  console.log(await value.catch(error => error.name));
});
