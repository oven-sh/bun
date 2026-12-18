// `bun test --aot` imports an HTML page in a statement only from a file that is named as one. A test file that imports another file so fails, and the files beside it run.
import { expect } from "bun:test";
import { bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const beside = `import { expect, test } from "bun:test";\ntest("beside", () => expect(1).toBe(1));\n`;

test.concurrent("a statement that imports a page under another name fails its test file alone", async () => {
  using dir = tempDir("page-under-another-name", {
    "page": "<p>hello</p>",
    "page.test.ts": `import page from "./page" with { type: "html" };
import { expect, test } from "bun:test";
test("page", () => expect(typeof page).toBe("object"));
`,
    "beside.test.ts": beside,
  });
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot"], String(dir));
  expect(stderr).toContain("(pass) beside");
  expect(stderr).toContain(
    "error: bun test --aot imports an HTML page only from a file that is named as one, like page.html\n",
  );
  expect(stderr).not.toContain("(pass) page");
  expect(exitCode).toBe(1);
});

test.concurrent("import() loads a page under another name", async () => {
  using dir = tempDir("page-under-another-name", {
    "page": "<p>hello</p>",
    "page.test.ts": `import { expect, test } from "bun:test";
test("page", async () => {
  expect(typeof (await import("./page", { with: { type: "html" } })).default).toBe("object");
});
`,
    "beside.test.ts": beside,
  });
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot"], String(dir));
  expect(stderr).toContain("(pass) beside");
  expect(stderr).toContain("(pass) page");
  expect(exitCode).toBe(0);
});
