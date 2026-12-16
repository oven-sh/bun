// `bun test --aot` imports an HTML page only from a file that is named as one. A test file that imports another file as a page fails, and the files beside it run.
import { expect } from "bun:test";
import { bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const imports = {
  "import()": `import { expect, test } from "bun:test";
test("page", async () => {
  expect(typeof (await import("./page", { with: { type: "html" } })).default).toBe("object");
});
`,
  "import": `import page from "./page" with { type: "html" };
import { expect, test } from "bun:test";
test("page", () => expect(typeof page).toBe("object"));
`,
};

test.concurrent.each(Object.entries(imports))(
  "%s of a page under another name fails its test file alone",
  async (_, text) => {
    using dir = tempDir("page-under-another-name", {
      "page": "<p>hello</p>",
      "page.test.ts": text,
      "beside.test.ts": `import { expect, test } from "bun:test";\ntest("beside", () => expect(1).toBe(1));\n`,
    });
    const { stderr, exitCode } = await run([bunExe(), "test", "--aot"], String(dir));
    expect(stderr).toContain("(pass) beside");
    expect(stderr).toContain("imports an HTML page only from a file that is named as one");
    expect(stderr).not.toContain("(pass) page");
    expect(exitCode).toBe(1);
  },
);
