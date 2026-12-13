import { isLinux } from "harness";
import { devTest, minimalFramework } from "../bake-harness";

const app = `export default { idleTimeout: 0, app: { framework: ${JSON.stringify(minimalFramework)} } }`;

if (isLinux) {
  devTest("Python modules run again with what they import", {
    files: {
      "bun.app.ts": app,
      "routes/index.ts": `
        import { v } from "../outer.py";
        import { runs } from "../apart.py";
        import { dumps } from "python:json";
        export default () => new Response(dumps([v, runs]));`,
      "outer.py": `from pkg.inner import a\nfrom script import b\nv = a + b`,
      "apart.py": `import js\nruns = js.runs = getattr(js, "runs", 0) + 1`,
      "pkg/__init__.py": ``,
      "pkg/inner.py": `a = "a1"`,
      "script.ts": `import "./outer.py"; export const b = "b1"`,
    },
    async test(dev) {
      await dev.fetch("/").equals(`["a1b1", 1]`);
      await dev.write("pkg/inner.py", `a = "a2"`);
      await dev.fetch("/").equals(`["a2b1", 1]`);
      await dev.write("script.ts", `export const b = "b2"`);
      await dev.fetch("/").equals(`["a2b2", 1]`);
      await dev.write("pkg/inner.py", `from .later import a`);
      await dev.write("pkg/later.py", `a = "a3"`);
      await dev.fetch("/").equals(`["a3b2", 1]`);
    },
  });
  devTest("modules of both languages wait for each other", {
    files: {
      "bun.app.ts": app,
      "routes/index.ts": `import { v } from "../a.py"; const copy = v; export default () => new Response(copy);`,
      "a.py": `from b import v`,
      "b.ts": `import { v as c } from "./c.py"; export const v = (await c) + require("./d.py").v`,
      "c.py": `import asyncio\nv = await asyncio.sleep(0.001, "c")`,
      "d.py": `v = "d"`,
    },
    async test(dev) {
      await dev.fetch("/").equals("cd");
    },
  });
}
