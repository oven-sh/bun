import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { endChildren, spawn } from "../../children";

afterAll(endChildren);

// These look formatted. What becomes of them depends on the flavor.
// prettier-ignore
test.concurrent.each([
  ["prettier", "a.js", "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy((a = b([c, d])) => {\n  s;\n});\n", "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy(\n  (a = b([c, d])) => {\n    s;\n  },\n);\n"],
  ["prettier", "a.js", "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy((x) => (a = bb([cc, d])) => {\n  s;\n});\n", "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy(\n  (x) =>\n    (a = bb([cc, d])) => {\n      s;\n    },\n);\n"],
  ["prettier", "a.jsx", "yyyyyyyyy(\n  (xxxxxxxxxxxxxxxxxxxxxxxx) =>\n    (aaaaaaaaaaaaaaa = <b>ccccccccccccccc ddddddddddddddddddd</b>) => {\n      s;\n    },\n);\n", "yyyyyyyyy((xxxxxxxxxxxxxxxxxxxxxxxx) => (aaaaaaaaaaaaaaa = <b>\n      ccccccccccccccc ddddddddddddddddddd\n    </b>) => {\n  s;\n});\n"],
  ["prettier", "a.js", "class A {\n  #a(\n    b,\n    // c\n  ) {}\n}\n", "class A {\n  #a(b) // c\n  {}\n}\n"],
  ["prettier", "a.ts", "class A {\n  #a;\n  b() {\n    x =\n      #a in\n      ((\n        aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,\n        bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb,\n      ) =>\n        (c) =>\n          d);\n  }\n}\n", "class A {\n  #a;\n  b() {\n    x =\n      #a in\n      ((\n          aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,\n          bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb,\n        ) =>\n        (c) =>\n          d);\n  }\n}\n"],
  ["oxfmt", "a.ts", "a(\n  () => {\n    s;\n  },\n  [/* c */],\n);\n", "a(() => {\n  s;\n}, [/* c */]);\n"],
  ["prettier", "a.js", "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy(z, function (a = b([c, d])) {\n  e;\n});\n", "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy(\n  z,\n  function (a = b([c, d])) {\n    e;\n  },\n);\n"],
  ["prettier", "a.js", "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy((a = import([c, d])) => {\n  e;\n});\n", "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy(\n  (a = import([c, d])) => {\n    e;\n  },\n);\n"],
  ["prettier", "a.ts", "y(z, y, function f<\n  T,\n>(aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa?: readonly T[]): A | B {\n  s;\n});\n", "y(z, y, function f<T>(aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa?: readonly T[]):\n  A | B {\n  s;\n});\n"],
])("as %s: %s %j", async (flavor, name, input, output) => {
  using dir = tempDir("bun-format-settled", { [name]: input });
  await using proc = spawn({
    cmd: [bunExe(), "fmt", "--no-config", "--flavor=" + flavor],
    env: bunEnv,
    cwd: String(dir),
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  expect(await proc.exited).toBe(0);
  expect(readFileSync(join(String(dir), name), "utf8")).toBe(output);
});
