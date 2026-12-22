import { expect, test } from "bun:test";
test("the page", async () => {
  const { default: page } = await import("./page.html");
  using server = Bun.serve({ port: 0, development: false, routes: { "/": page } });
  const response = await fetch(server.url);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("<p>text</p>");
});
