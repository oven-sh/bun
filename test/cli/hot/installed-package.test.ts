// A package is installed, as by `bun add` in another terminal, while Bun runs.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function install(root: string) {
  const folder = join(root, "node_modules/first");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), `{ "name": "first", "main": "index.js" }`);
  writeFileSync(join(folder, "index.js"), `exports.value = "installed " + 42;`);
  writeFileSync(join(root, "bun.lock.tmp"), "{}");
  renameSync(join(root, "bun.lock.tmp"), join(root, "bun.lock"));
}

const patience = 10_000;

function start(cmd: string[], cwd: string) {
  const proc = Bun.spawn({
    cmd: [bunExe(), ...cmd],
    cwd,
    env: { ...bunEnv, NODE_ENV: "development", BUN_CONFIG_REGISTRY: "http://127.0.0.1:1/" },
    stdout: "pipe",
    stderr: "inherit",
  });
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const printed = async (what: RegExp) => {
    const deadline = setTimeout(() => proc.kill(), patience);
    try {
      for (;;) {
        const found = text.match(what);
        if (found) return found;
        const { done, value } = await reader.read();
        if (done) throw new Error(`the process has ended, or took too long, and has not printed ${what}: ${text}`);
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      clearTimeout(deadline);
    }
  };
  return { proc, printed };
}

const modules = [
  ["without a node_modules", false],
  ["beside other packages", true],
] as const;

test.concurrent.each(modules)("bun --hot finds a package that was installed %s", async (_, hasModules) => {
  using dir = tempDir("hot-installed-package", {
    "package.json": `{ "name": "app" }`,
    "src/main.ts": `
    setInterval(() => {}, 1000);
    import("first").then(it => console.log(it.value), () => console.log("missing"));
  `,
  });
  const root = String(dir);
  if (hasModules) mkdirSync(join(root, "node_modules/other"), { recursive: true });
  const { proc, printed } = start(["--hot", "src/main.ts"], root);
  await using _proc = proc;
  await printed(/missing/);
  install(root);
  writeFileSync(
    join(root, "src/main.ts"),
    `setInterval(() => {}, 1000);\nimport("first").then(it => console.log(it.value));`,
  );
  await printed(/installed 42/);
});

test.concurrent.each(modules)("the development server finds a package that was installed %s", async (_, hasModules) => {
  using dir = tempDir("dev-server-installed-package", {
    "package.json": `{ "name": "app" }`,
    "src/index.html": `<script type="module" src="./page.ts"></script>`,
    "src/page.ts": `import { value } from "first";\nconsole.log(value);`,
    "src/server.ts": `
    import page from "./index.html";
    const server = Bun.serve({ port: 0, development: true, routes: { "/": page } });
    console.log("at " + server.url);
  `,
  });
  const root = String(dir);
  if (hasModules) mkdirSync(join(root, "node_modules/other"), { recursive: true });
  const { proc, printed } = start(["src/server.ts"], root);
  await using _proc = proc;
  const [, url] = await printed(/at (\S+)/);
  const load = async () => {
    const html = await (await fetch(url)).text();
    const script = html.match(/src="([^"]+\.js)"/)?.[1];
    const response = script && (await fetch(new URL(script, url)));
    return response && response.ok ? await response.text() : "failed";
  };
  expect(await load()).not.toContain(`"installed "`);
  install(root);
  // The server notices the change by itself.
  const deadline = performance.now() + patience;
  for (let page = await load(); !page.includes(`"installed "`); page = await load()) {
    if (performance.now() > deadline) throw new Error("the server still answers without the package: " + page);
    await Bun.sleep(100);
  }
});
