import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import solid, { composeSourceMap, SolidPlugin } from "../src";

const fixture = (file: string) => join(import.meta.dir, "fixtures", file);

test.each(["node", "bun"] as const)("renders nested TSX and JSX for %s", async target => {
  const { outputs } = await Bun.build({
    target,
    entrypoints: [fixture("server.tsx")],
    plugins: [solid],
  });
  const url = URL.createObjectURL(outputs[0]);
  try {
    const { html } = await import(url);
    const window = new Window();
    try {
      window.document.body.innerHTML = html;
      const span = window.document.querySelector("main > span")!;
      expect(span.textContent).toBe("Hello from TSX");
      expect(span.hasAttribute("_hk")).toBeTrue();
    } finally {
      await window.happyDOM.close();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
});

test.each([false, true])("renders in a browser with refresh set to %s", async hmr => {
  const { outputs } = await Bun.build({
    target: "browser",
    entrypoints: [fixture("client.tsx")],
    format: "iife",
    conditions: hmr ? ["development"] : [],
    // Like Bun's dev server, expose only direct property accesses. A bare
    // import.meta.hot cannot be passed to the Solid runtime.
    define: {
      "import.meta.hot": "true",
      "import.meta.hot.accept": "hot.accept",
      "import.meta.hot.data": "hot.data",
      "import.meta.hot.dispose": "hot.dispose",
    },
    plugins: [SolidPlugin({ hmr, sourceMap: true })],
    sourcemap: "linked",
  });
  const code = await outputs[0].text();
  const window = new Window();
  try {
    let registered = 0;
    const hot = {
      data: {},
      accept(callback?: () => void) {
        if (callback) registered++;
      },
      dispose() {},
    };
    new Function("document", "window", "hot", code)(window.document, window, hot);
    const main = window.document.querySelector("main")!;
    expect(main.textContent).toBe("Hello from TSX");
    expect(main.title.trim()).toBe('_$$refresh("vite", import.meta.hot, _REGISTRY);');
    expect(registered).toBe(hmr ? 2 : 0);
  } finally {
    await window.happyDOM.close();
  }

  const raw = await outputs[0].sourcemap!.json();
  const map = composeSourceMap(raw);
  expect(raw.debugId).toBeString();
  expect(map.debugId).toBe(raw.debugId);
  for (const file of ["Label.jsx", "App.tsx", "client.tsx", "message.tsx"]) {
    const index = map.sources.findIndex(source => source?.endsWith(file));
    expect(map.sourcesContent?.[index]).toBe(await Bun.file(fixture(file)).text());
  }
  const lines = code.split("\n");
  const row = lines.findLastIndex(line => line.includes("props.text"));
  expect(row).toBeGreaterThanOrEqual(0);
  const original = originalPositionFor(new TraceMap(map), { line: row + 1, column: lines[row].indexOf("props.text") });
  expect(original.source).toEndWith("Label.jsx");
  const source = await Bun.file(fixture("Label.jsx")).text();
  const before = source.slice(0, source.indexOf("props.text")).split("\n");
  expect(original.line).toBe(before.length);
  expect(original.column).toBe(before.at(-1)!.length);
});

test.each([false, true])("compiles both sides of an HTML import with refresh set to %s", async hmr => {
  const { outputs } = await Bun.build({
    target: "bun",
    entrypoints: [fixture("fullstack.ts")],
    plugins: [SolidPlugin({ hmr })],
  });
  const server = outputs.find(output => output.path.endsWith("fullstack.js"))!;
  const url = URL.createObjectURL(server);
  try {
    const { html, page } = await import(url);
    expect(html).toContain("Hello from TSX");
    const script = page.files.find((file: { loader: string }) => file.loader === "js");
    const client = outputs.find(output => output.path === script.path)!;
    const window = new Window();
    try {
      new Function("document", "window", await client.text())(window.document, window);
      expect(window.document.querySelector("main > span")?.textContent).toBe("Hello from TSX");
    } finally {
      await window.happyDOM.close();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
});

test("keeps side effects of unused named imports in JSX", async () => {
  const { outputs } = await Bun.build({
    target: "browser",
    entrypoints: [fixture("effect.jsx")],
    format: "iife",
    plugins: [solid],
  });
  const window = new Window();
  try {
    new Function("document", await outputs[0].text())(window.document);
    expect(window.document.body.dataset.registered).toBe("yes");
  } finally {
    await window.happyDOM.close();
  }
});

test("renders TSX registered through a runtime preload", async () => {
  const proc = Bun.spawn({
    cmd: [
      process.execPath,
      "--preload",
      fixture("preload.ts"),
      "-e",
      'import { html } from "./server.tsx"; console.log(html)',
    ],
    cwd: fixture("."),
    stderr: "pipe",
    timeout: 10000,
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  expect(stderr).toBe("");
  expect(stdout).toContain("Hello from TSX");
  expect(exitCode).toBe(0);
});

test.each([false, true])("renders a package with includeDependencies set to %s", async includeDependencies => {
  const root = mkdtempSync(join(import.meta.dir, "solid-dep-"));
  try {
    const dep = join(root, "node_modules", "@test", "widget");
    await Bun.write(
      join(dep, "package.json"),
      JSON.stringify({ exports: { solid: "./solid.jsx", default: "./default.js" } }),
    );
    await Bun.write(join(dep, "solid.jsx"), "export const Widget = () => <b>Solid export</b>;");
    await Bun.write(join(dep, "default.js"), 'export const Widget = () => "default";');
    const entry = join(root, "entry.tsx");
    await Bun.write(
      entry,
      `import { renderToString } from "@solidjs/web";
      import { Widget } from "@test/widget";
      export const html = renderToString(() => <Widget />);`,
    );
    const { outputs } = await Bun.build({
      target: "bun",
      entrypoints: [entry],
      plugins: [SolidPlugin({ includeDependencies })],
    });
    const url = URL.createObjectURL(outputs[0]);
    try {
      const { html } = await import(url);
      if (includeDependencies) expect(html).toContain(">Solid export</b>");
      else expect(html).toBe("default");
    } finally {
      URL.revokeObjectURL(url);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("@refresh reload requests a page reload when Bun accepts the edit", async () => {
  const { outputs } = await Bun.build({
    entrypoints: [fixture("reload.tsx")],
    format: "iife",
    define: { "import.meta.hot": "true", "import.meta.hot.accept": "accept" },
    plugins: [SolidPlugin({ hmr: true })],
  });
  let reloads = 0;
  const location = { reload: () => reloads++ };
  const accept = (callback: () => void) => callback();
  new Function("globalThis", "accept", await outputs[0].text())({ location }, accept);
  expect(reloads).toBe(1);
});
