// `import.meta.glob()` is only re-expanded when the calling file is re-bundled, so each test rewrites that file.
import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { devTest, emptyHtmlFile, minimalFramework } from "../bake-harness";

const index = (label: string) => `
  const eager = import.meta.glob("./modules/*.ts", { eager: true, import: "default" });
  const lazy = import.meta.glob("./modules/*.ts", { import: "default" });
  const loaded = await Promise.all(Object.values(lazy).map(load => load()));
  console.log("${label} " + JSON.stringify(eager) + " " + loaded.join());
`;

devTest("import.meta.glob in a client bundle", {
  files: {
    "index.html": emptyHtmlFile({
      styles: [],
      scripts: ["index.ts"],
    }),
    "index.ts": index("first"),
    "modules/a.ts": `export default "a";`,
    "modules/b.ts": `export default "b";`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    await c.expectMessage(`first {"./modules/a.ts":"a","./modules/b.ts":"b"} a,b`);

    writeFileSync(dev.join("modules/c.ts"), `export default "c";`);
    await c.expectReload(async () => {
      await dev.write("index.ts", index("second"));
    });
    await c.expectMessage(`second {"./modules/a.ts":"a","./modules/b.ts":"b","./modules/c.ts":"c"} a,b,c`);
  },
});

const route = (label: string) => `
  export default function () {
    return new Response("${label} " + Object.keys(import.meta.glob(["../modules/**/*.ts", "!**/skip.ts"])).join());
  }
`;

devTest("import.meta.glob in a server bundle", {
  framework: minimalFramework,
  files: {
    "routes/index.ts": route("first"),
    "modules/a.ts": `throw new Error("not imported");`,
    "modules/nested/b.ts": `throw new Error("not imported");`,
    "modules/nested/skip.ts": `throw new Error("not imported");`,
  },
  async test(dev) {
    await dev.fetch("/").equals("first ../modules/a.ts,../modules/nested/b.ts");

    writeFileSync(dev.join("modules/nested/c.ts"), `throw new Error("not imported");`);
    await dev.write("routes/index.ts", route("second"));
    await dev.fetch("/").equals("second ../modules/a.ts,../modules/nested/b.ts,../modules/nested/c.ts");
  },
});

devTest("import.meta.glob with ?raw or ?url keeps its loader when a matched file is saved", {
  files: {
    "index.html": emptyHtmlFile({ scripts: ["index.ts"] }),
    "index.ts": `
      const lazy = import.meta.glob("./posts/*.json", { query: "?raw", import: "default" });
      const eager = import.meta.glob("./notes/*.json", { query: "?raw", import: "default", eager: true });
      const urls = import.meta.glob("./assets/*.json", { query: "?url", import: "default", eager: true });
      const old = import.meta.glob("./old/*.json", { as: "raw" });
      console.log("lazy:" + typeof (await lazy["./posts/a.json"]()) + ":" + (await lazy["./posts/a.json"]()));
      console.log("eager:" + typeof eager["./notes/b.json"] + ":" + eager["./notes/b.json"]);
      console.log("url:" + /^\\/_bun\\/asset\\/.+\\.json$/.test(urls["./assets/c.json"]));
      console.log("as:" + typeof (await old["./old/d.json"]()) + ":" + (await old["./old/d.json"]()));
    `,
    "posts/a.json": `{"a":1}`,
    "notes/b.json": `{"b":1}`,
    "assets/c.json": `{"c":1}`,
    "old/d.json": `{"d":1}`,
  },
  async test(dev) {
    await using c = await dev.client("/");
    const logged = {
      "posts/a.json": `lazy:string:{"a":1}`,
      "notes/b.json": `eager:string:{"b":1}`,
      "assets/c.json": "url:true",
      "old/d.json": `as:string:{"d":1}`,
    };
    await c.expectMessage(...Object.values(logged));

    // The second save of a file finds what the first save left in the graph.
    for (const version of [2, 3]) {
      for (const [file, contents, message] of [
        ["posts/a.json", `{"a":${version}}`, `lazy:string:{"a":${version}}`],
        ["notes/b.json", `{"b":${version}}`, `eager:string:{"b":${version}}`],
        ["assets/c.json", `{"c":${version}}`, "url:true"],
        ["old/d.json", `{"d":${version}}`, `as:string:{"d":${version}}`],
      ] as const) {
        await c.expectReload(async () => {
          await dev.write(file, contents);
        });
        logged[file] = message;
        await c.expectMessage(...Object.values(logged));
      }
    }
  },
});

devTest("a server file that import.meta.glob imports with ?raw is not run when it is saved", {
  framework: minimalFramework,
  files: {
    "examples/a.ts": `globalThis.exampleRan = true; export default "one";`,
    "routes/index.ts": `
      const sources = import.meta.glob("../examples/*.ts", { query: "?raw", import: "default" });
      export default async function () {
        return Response.json({ source: await sources["../examples/a.ts"](), ran: globalThis.exampleRan === true });
      }
    `,
  },
  async test(dev) {
    await dev.fetch("/").equals({ source: `globalThis.exampleRan = true; export default "one";`, ran: false });
    await dev.write("examples/a.ts", `globalThis.exampleRan = true; export default "two";`);
    await dev.fetch("/").equals({ source: `globalThis.exampleRan = true; export default "two";`, ran: false });
  },
});

// One file has a plain glob and a ?raw glob of the same files: two imports of each file, which ask for two loaders.
// The first import of a file decides, as it does in the first bundle.
const gallery = (mark: string) => `
  const modules = import.meta.glob("../examples/*.ts", { import: "default" });
  const sources = import.meta.glob("../examples/*.ts", { query: "?raw", import: "default" });
  export default async function () {
    const key = "../examples/a.ts";
    return Response.json({ module: await modules[key](), source: await sources[key]() });
  }
  // ${mark}
`;
devTest("a plain glob and a ?raw glob of one file: a save of the importer bundles the file no more", {
  framework: minimalFramework,
  files: {
    "examples/a.ts": `export default "one";`,
    "routes/index.ts": gallery("first"),
  },
  async test(dev) {
    expect(await dev.fetch("/").json()).toEqual({ module: "one", source: "one" });
    await dev.write("routes/index.ts", gallery("second"));
    expect(await dev.fetch("/").json()).toEqual({ module: "one", source: "one" });
    await dev.write("examples/a.ts", `export default "two";`);
    expect(await dev.fetch("/").json()).toEqual({ module: "two", source: "two" });
    await dev.write("routes/index.ts", gallery("third"));
    expect(await dev.fetch("/").json()).toEqual({ module: "two", source: "two" });
  },
});
