import type { Subprocess } from "bun";
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, statSync } from "fs";
import { cp, readdir } from "fs/promises";
import { bunEnv, bunExe, isCI, isWindows, normalizeBunSnapshot, tempDir, tempDirWithFiles } from "harness";
import path from "path";
import { npmAtOneMoment } from "../../_util/npm-at-one-moment";

async function getServerUrl(process: Subprocess<any, "pipe", any>, all = { text: "" }) {
  // Read the port number from stdout
  const decoder = new TextDecoder();
  let serverUrl = "";
  all.text = "";

  const reader = process.stdout.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const textChunk = decoder.decode(value, { stream: true });
    all.text += textChunk;
    console.log(textChunk);

    if (all.text.includes("http://")) {
      serverUrl = all.text.trim();
      serverUrl = serverUrl.slice(serverUrl.indexOf("http://"));

      serverUrl = serverUrl.slice(0, serverUrl.indexOf("\n"));
      if (URL.canParse(serverUrl)) {
        break;
      }

      serverUrl = serverUrl.slice(0, serverUrl.indexOf("/n"));
      serverUrl = serverUrl.slice(0, serverUrl.lastIndexOf("/"));
      serverUrl = serverUrl.trim();

      if (URL.canParse(serverUrl)) {
        break;
      }
    }
  }
  reader.releaseLock();

  if (!serverUrl) {
    throw new Error("Could not find server URL in stdout: " + all.text);
  }

  return serverUrl;
}

async function checkBuildOutput(dir: string) {
  const distDir = path.join(dir, "dist");
  const files = await readdir(distDir);
  expect(files.some(f => f.endsWith(".js"))).toBe(true);
  expect(files.some(f => f.endsWith(".html"))).toBe(true);
  expect(files.some(f => f.endsWith(".css"))).toBe(true);
}

let dir_with_happy_dom = tempDirWithFiles("happy-dom", {
  ["package.json"]: JSON.stringify({
    name: "happy-dom-tester",
    version: "0.0.0",
    dependencies: {
      "@happy-dom/global-registrator": "17.1.1",
    },
  }),
});

async function fetchAndInjectHTML(url: string) {
  var subprocess = Bun.spawn({
    cmd: [
      bunExe(),
      "--eval",
      `
        const url = ${JSON.stringify(url)};
        const initial = await fetch(url).then(r => r.text());
        import { GlobalRegistrator } from "@happy-dom/global-registrator";
        GlobalRegistrator.register({
          url,
        });
        globalThis.WebSocket = class {
          constructor(url) {
          }
        };

        location.href = url;
        document.write(initial);
        window.happyDOM.waitUntilComplete().then(() => {
          const html = document.documentElement.outerHTML;
          process.stdout.write(html, () => {
            process.exit(0);
          });
        });
      `,
    ],
    cwd: dir_with_happy_dom,
    env: bunEnv,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "inherit",
  });

  await subprocess.exited;
  return await subprocess.stdout.text();
}

for (const development of [true, false]) {
  describe(`development: ${development}`, () => {
    const normalizeHTML = normalizeHTMLFn(development);
    const env = {
      ...bunEnv,
      BUN_PORT: "0",
      NODE_ENV: development ? undefined : "production",
    };
    beforeEach(() => void Object.assign(env, npmAtOneMoment()));

    const devServerLabel = development ? " dev server" : "";
    describe("react spa (no tailwind)", async () => {
      let dir: string;
      beforeEach(async () => {
        dir = tempDirWithFiles("react-spa-no-tailwind", {
          "README.md": "Hello, world!",
        });

        await cp(path.join(__dirname, "react-spa-no-tailwind"), dir, {
          recursive: true,
          force: true,
        });
      });

      test.todoIf(isCI || isWindows)("dev server", async () => {
        console.log({ dir });
        await using process = Bun.spawn([bunExe(), "create", "./index.jsx"], {
          cwd: dir,
          env: env,
          stdout: "pipe",
          stdin: "ignore",
        });
        const all = { text: "" };

        const serverUrl = await getServerUrl(process, all);

        try {
          console.log({ dir });
          const content = await fetchAndInjectHTML(serverUrl);
          expect(normalizeHTML(content)).toMatchSnapshot();

          expect(
            all.text
              .replaceAll(Bun.version, "*.*.*")
              .replaceAll(Bun.version_with_sha, "*.*.*")
              .replace(/v\d+\.\d+\.\d+(?:\s*\([a-f0-9]+\))?(?:-(debug|canary.*))?/g, "v*.*.*") // Handle version with git hash
              .replace(/\[\d+\.?\d*m?s\]/g, "[*ms]")
              .replace(/@\d+\.\d+\.\d+/g, "@*.*.*")
              .replace(/\d+\.\d+\s*ms/g, "*.** ms")
              .replace(/^\s+/gm, "") // Remove leading spaces
              .replace(/installed react(-dom)?@\d+\.\d+\.\d+/g, "installed react$1@*.*.*") // Handle react versions
              .trim()
              .replaceAll(serverUrl, "http://[SERVER_URL]"),
          ).toMatchSnapshot();
        } finally {
          process.kill();
        }
      });

      test.todoIf(isWindows)("build", async () => {
        {
          const process = Bun.spawn([bunExe(), "create", "./index.jsx"], {
            cwd: dir,
            env: env,
            stdout: "pipe",
            stdin: "ignore",
          });
          const all = { text: "" };
          const serverUrl = await getServerUrl(process, all);
          process.kill();
        }

        const process = Bun.spawn([bunExe(), "run", "build"], {
          cwd: dir,
          env: env,
          stdout: "pipe",
        });

        await process.exited;
        await checkBuildOutput(dir);
      });
    });

    describe("react spa (tailwind)", async () => {
      let dir: string;
      beforeEach(async () => {
        dir = tempDirWithFiles("react-spa-tailwind", {
          "index.tsx": await Bun.file(path.join(__dirname, "tailwind.tsx")).text(),
        });
      });

      test.todoIf(isCI || isWindows)("dev server", async () => {
        const process = Bun.spawn([bunExe(), "create", "./index.tsx"], {
          cwd: dir,
          env: env,
          stdout: "pipe",
          stdin: "ignore",
        });
        const all = { text: "" };
        console.log({ dir });
        const serverUrl = await getServerUrl(process, all);
        console.log(serverUrl);

        try {
          const content = await fetchAndInjectHTML(serverUrl);

          expect(normalizeHTML(content)).toMatchSnapshot();

          expect(
            all.text
              .replaceAll(Bun.version_with_sha, "*.*.*")
              .replace(/Bun (v\d+\.\d+\.\d+)/, "Bun *.*.*")
              .replace(/\[\d+\.?\d*m?s\]/g, "[*ms]")
              .replace(/@\d+\.\d+\.\d+/g, "@*.*.*")
              .replace(/\d+\.\d+\s*ms/g, "*.** ms")
              .replace(/^\s+/gm, "")
              .replace(/installed (react(-dom)?|tailwindcss)@\d+\.\d+\.\d+/g, "installed $1@*.*.*")
              .trim()
              .replaceAll(serverUrl, "http://[SERVER_URL]"),
          ).toMatchSnapshot();
        } finally {
          process.kill();
        }
      });

      test.todoIf(isWindows)("build", async () => {
        {
          const process = Bun.spawn([bunExe(), "create", "./index.tsx"], {
            cwd: dir,
            env: env,
            stdout: "pipe",
            stdin: "ignore",
          });
          const all = { text: "" };
          const serverUrl = await getServerUrl(process, all);
          process.kill();
        }

        const process = Bun.spawn([bunExe(), "run", "build"], {
          cwd: dir,
          env: env,
          stdout: "pipe",
        });

        await process.exited;
        await checkBuildOutput(dir);
      });
    });

    describe("shadcn/ui", async () => {
      let dir: string;
      beforeEach(async () => {
        dir = tempDirWithFiles("shadcn-ui", {
          "index.tsx": await Bun.file(path.join(__dirname, "shadcn.tsx")).text(),
        });
      });

      test.todoIf(isCI || isWindows)("dev server", async () => {
        const process = Bun.spawn([bunExe(), "create", "./index.tsx"], {
          cwd: dir,
          env: env,
          stdout: "pipe",
          stdin: "ignore",
        });
        const all = { text: "" };
        const serverUrl = await getServerUrl(process, all);
        console.log(serverUrl);
        console.log(dir);
        try {
          const content = await fetchAndInjectHTML(serverUrl);

          // Check for components.json
          const componentsJson = await Bun.file(path.join(dir, "components.json")).exists();
          expect(componentsJson).toBe(true);

          expect(
            all.text
              .replaceAll(Bun.version_with_sha, "*.*.*")
              .replaceAll(Bun.version, "*.*.*")
              .replace(/\[\d+\.?\d*m?s\]/g, "[*ms]")
              .replace(/@\d+\.\d+\.\d+/g, "@*.*.*")
              .replace(/\d+\.\d+\s*ms/g, "*.** ms")
              .replace(/^\s+/gm, "")
              .replace(
                /installed (react(-dom)?|@radix-ui\/.*|tailwindcss|class-variance-authority|clsx|lucide-react|tailwind-merge)@\d+\.\d+\.\d+/g,
                "installed $1@*.*.*",
              )
              .trim()
              .replaceAll(serverUrl, "http://[SERVER_URL]"),
          ).toMatchSnapshot();
          expect(normalizeHTML(content)).toMatchSnapshot();
        } finally {
          process.kill();
        }
      });

      test.todoIf(isCI || isWindows)("build", async () => {
        {
          const process = Bun.spawn([bunExe(), "create", "./index.tsx"], {
            cwd: dir,
            env: env,
            stdout: "pipe",
            stdin: "ignore",
          });
          const all = { text: "" };
          const serverUrl = await getServerUrl(process, all);
          process.kill();
        }

        const process = Bun.spawn([bunExe(), "run", "build"], {
          cwd: dir,
          env: env,
          stdout: "pipe",
        });

        await process.exited;
        await checkBuildOutput(dir);
      });
    });
  });
}

// Windows: `bun create` never prints the "--only-missing install" line this
// asserts on, so the dependency detection cannot be observed there.
test.todoIf(isWindows)("auto-install passes detected dependencies as positionals", async () => {
  using dir = tempDir("create-arg-separator", {
    "Component.tsx": `import "--trust";

export default function Component() {
  return <div>Hello</div>;
}
`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "create", "./Component.tsx"],
    cwd: String(dir),
    env: {
      ...bunEnv,
      // Unreachable registry so the spawned install fails fast offline.
      BUN_CONFIG_REGISTRY: "http://localhost:1/",
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });

  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

  const installLine = stdout.split("\n").find(line => line.includes("--only-missing install"));
  expect(installLine).toBeDefined();
  expect(installLine).toContain(" install -- ");
});

test("a file without a component export prints a hint with valid example code", async () => {
  using dir = tempDir("create-no-export", {
    "Component.tsx": `function Component() {
  return <div>Hello</div>;
}
console.log(Component);
`,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "create", "./Component.tsx"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toBe("");
  // The progress is shown once half a second has passed.
  expect(normalizeBunSnapshot(stderr.replace(/^Analyzing .*\n/gm, ""), String(dir))).toMatchInlineSnapshot(`
    "error: No component export found in "<dir>/Component.tsx"

    Please add an export to your file. For example:

       export default function MyApp() {
         return <div>Hello World</div>;
       }"
  `);
  expect(exitCode).toBe(1);
});

// The stylesheets that `bun create` writes, byte for byte. A test that puts one of
// them on disk sets up what an earlier run left behind.
const projects = path.join(import.meta.dir, "../../../src/runtime/cli/create/projects");
const REACT_CSS = readFileSync(path.join(projects, "react-spa/REPLACE_ME_WITH_YOUR_APP_FILE_NAME.css"), "utf8");
const TAILWIND_CSS = readFileSync(
  path.join(projects, "react-tailwind-spa/REPLACE_ME_WITH_YOUR_APP_FILE_NAME.css"),
  "utf8",
);
const SHADCN_CSS = readFileSync(path.join(projects, "react-shadcn-spa/REPLACE_ME_WITH_YOUR_APP_FILE_NAME.css"), "utf8");
const SHADCN_INDEX_CSS = readFileSync(path.join(projects, "react-shadcn-spa/styles/index.css"), "utf8");
const SHADCN_GLOBALS_CSS = readFileSync(path.join(projects, "react-shadcn-spa/styles/globals.css"), "utf8");

// The `create` lines of each template in an empty directory, for the component `${c}.tsx`.
// For ./index.tsx the shadcn/ui template names index.css twice: two of its rows are that one path.
const templates = {
  react: (c: string) => [`${c}.css`, `${c}.html`, `${c}.client.tsx`, "package.json"],
  tailwind: (c: string) => [`${c}.build.ts`, `${c}.css`, `${c}.html`, `${c}.client.tsx`, "bunfig.toml", "package.json"],
  shadcn: (c: string) => [
    "lib/utils.ts",
    "index.css",
    `${c}.build.ts`,
    `${c}.client.tsx`,
    `${c}.css`,
    `${c}.html`,
    "styles/globals.css",
    "bunfig.toml",
    "package.json",
    "tsconfig.json",
    "components.json",
  ],
};

const div = (className: string) => `export default function App() { return <div className="${className}">hi</div>; }\n`;
const reactApp = div("card");
const tailwindApp = div("flex items-center p-4 text-xl");
const shadcnApp = `import { Button } from "@/components/ui/button";\nexport default function App() { return <Button>hi</Button>; }\n`;

// Runs `bun create <entry>` in `cwd`. The registry has no packages, so
// `bun create` writes the template files and then fails at the install step.
async function create(cwd: string, entry: string, ...flags: string[]) {
  const { install, ...result } = await createAndReadInstall(cwd, entry, ...flags);
  return result;
}

// The same run. `install` holds the package names of its install command.
async function createAndReadInstall(cwd: string, entry: string, ...flags: string[]) {
  using registry = Bun.serve({ port: 0, fetch: () => new Response(null, { status: 404 }) });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "create", entry, ...flags],
    cwd,
    env: {
      ...bunEnv,
      BUN_CONFIG_REGISTRY: registry.url.href,
      // `bun create` exits without freeing the bundler. The ASAN lane would turn that into exit code 134.
      ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":"),
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  // `bun create` prints this line after it wrote the files. The line names what the template installs.
  const install = stdout.split("\n").find(line => line.includes("--only-missing install")) ?? "";
  expect({ reachedInstall: install !== "", exitCode }, stderr).toEqual({ reachedInstall: true, exitCode: 1 });
  return {
    template: install.includes("tw-animate-css") ? "shadcn" : install.includes("tailwindcss") ? "tailwind" : "react",
    install: install.slice(install.indexOf(" -- ") + " -- ".length).split(" "),
    created: stdout
      .split("\n")
      .filter(line => line.startsWith(" create "))
      .map(line => line.trim().split(/\s+/)[1]),
    kept: stdout
      .split("\n")
      .filter(line => line.endsWith(" (already exists, skipping)"))
      .map(line => line.trim().split(/\s+/)[1]),
    stderr,
  };
}

// Equal before and after a run means that the run did not write, truncate or replace the file.
function identity(file: string) {
  const { ino, size, mtimeNs, ctimeNs } = statSync(file, { bigint: true });
  return { ino, size, mtimeNs, ctimeNs };
}

// Windows: `bun create <component>` does not reach its install step there (see create-jsx.test.ts).
describe.concurrent.todoIf(isWindows)("bun create <component> and files that are already there", () => {
  const userCss = "/* my own stylesheet */\n.card { color: red; }\n";
  const packageJson = JSON.stringify({ name: "my-app", private: true });

  // The project is laid out as Vite and Create React App do it: the component
  // imports the stylesheet beside it.
  test.each([
    { title: "React", template: "react", entry: "src/App.tsx", component: reactApp, css: userCss },
    {
      title: "React + Tailwind, class names in the component",
      template: "tailwind",
      entry: "src/App.tsx",
      component: tailwindApp,
      css: userCss,
    },
    {
      title: "React + Tailwind, the generated stylesheet with the user's theme added",
      template: "tailwind",
      entry: "src/App.tsx",
      component: reactApp,
      css: TAILWIND_CSS + "@theme { --color-brand: #f00; }\n",
    },
    { title: "React + shadcn/ui", template: "shadcn", entry: "src/App.tsx", component: shadcnApp, css: userCss },
    // In the next two layouts the stylesheet of the component is also a fixed file name of the shadcn/ui template.
    {
      title: "React + shadcn/ui, ./index.tsx",
      template: "shadcn",
      entry: "index.tsx",
      component: shadcnApp,
      css: userCss,
    },
    {
      title: "React + shadcn/ui, ./styles/globals.tsx",
      template: "shadcn",
      entry: "styles/globals.tsx",
      component: shadcnApp,
      css: userCss,
    },
  ] as const)("keeps the user's stylesheet: $title", async ({ template, entry, component, css }) => {
    const base = entry.slice(0, -".tsx".length);
    const stylesheet = `${base}.css`;
    using dir = tempDir("create-jsx-files", {
      [entry]: `import "./${path.basename(stylesheet)}";\n${component}`,
      [stylesheet]: css,
      "package.json": packageJson,
    });
    const file = path.join(String(dir), stylesheet);
    const before = identity(file);

    const { stderr, ...result } = await create(String(dir), `./${entry}`);

    expect(
      {
        ...result,
        css: readFileSync(file, "utf8"),
        identity: identity(file),
        packageJson: readFileSync(path.join(String(dir), "package.json"), "utf8"),
      },
      stderr,
    ).toEqual({
      template,
      created: templates[template](base).filter(name => name !== stylesheet && name !== "package.json"),
      kept: [stylesheet, "package.json"],
      css,
      identity: before,
      packageJson,
    });
  });

  // No Tailwind here, but `App-header` holds `p-`, one of the substrings that
  // `bun create` takes for a Tailwind class name.
  test("keeps the user's stylesheet: the class names of a stock Create React App", async () => {
    const css = ".App-header { background-color: #282c34; }\n";
    using dir = tempDir("create-jsx-files", {
      "src/App.tsx": `import "./App.css";\nexport default function App() { return <div className="App"><header className="App-header">hi</header></div>; }\n`,
      "src/App.css": css,
    });

    const { stderr, created } = await create(String(dir), "./src/App.tsx");

    expect(created, stderr).toContain("src/App.html");
    expect(created).not.toContain("src/App.css");
    expect(readFileSync(path.join(String(dir), "src/App.css"), "utf8")).toBe(css);
  });

  test("finds the component through a backslash", async () => {
    using dir = tempDir("create-jsx-files", { "src/ui/App.tsx": reactApp });

    const { stderr, created } = await create(String(dir), "./src\\ui\\App.tsx");

    expect(created, stderr).toEqual(templates.react("src/ui/App"));
  });

  // An existing shadcn/ui project has these files already, and the template has a row for each name.
  test("keeps the user's index.css, styles/globals.css and lib/utils.ts beside a component of another name", async () => {
    const mine = ["index.css", "styles/globals.css", "lib/utils.ts"];
    const content = (name: string) => `/* my own ${name} */\n`;
    using dir = tempDir("create-jsx-files", {
      "src/App.tsx": shadcnApp,
      "package.json": packageJson,
      ...Object.fromEntries(mine.map(name => [name, content(name)])),
    });
    const files = mine.map(name => path.join(String(dir), name));
    const before = files.map(identity);

    const { stderr, ...result } = await create(String(dir), "./src/App.tsx");

    expect(
      { ...result, contents: files.map(file => readFileSync(file, "utf8")), identity: files.map(identity) },
      stderr,
    ).toEqual({
      template: "shadcn",
      created: templates.shadcn("src/App").filter(name => !mine.includes(name) && name !== "package.json"),
      kept: ["lib/utils.ts", "index.css", "styles/globals.css", "package.json"],
      contents: mine.map(content),
      identity: before,
    });
  });

  // Vite and Create React App keep the global stylesheet of a project at src/index.css.
  test("keeps the project's src/index.css when the command runs in src/", async () => {
    using dir = tempDir("create-jsx-files", { "src/App.tsx": shadcnApp, "src/index.css": userCss });
    const file = path.join(String(dir), "src/index.css");
    const before = identity(file);

    const { stderr, ...result } = await create(path.join(String(dir), "src"), "./App.tsx");

    expect({ ...result, css: readFileSync(file, "utf8"), identity: identity(file) }, stderr).toEqual({
      template: "shadcn",
      created: templates.shadcn("App").filter(name => name !== "index.css"),
      kept: ["index.css"],
      css: userCss,
      identity: before,
    });
  });

  // The page of ./index.tsx links the index.css that its own run wrote. A
  // shadcn/ui run for another component has a row for that name too.
  test.each([
    { template: "React", css: REACT_CSS },
    { template: "React + Tailwind", css: TAILWIND_CSS },
    { template: "React + shadcn/ui", css: SHADCN_CSS },
  ])(
    "a shadcn/ui run for ./src/App.tsx keeps the index.css of an earlier $template run for ./index.tsx",
    async ({ css }) => {
      using dir = tempDir("create-jsx-files", { "index.tsx": reactApp, "index.css": css, "src/App.tsx": shadcnApp });
      const file = path.join(String(dir), "index.css");
      const before = identity(file);

      const { stderr, ...result } = await create(String(dir), "./src/App.tsx");

      expect({ ...result, css: readFileSync(file, "utf8"), identity: identity(file) }, stderr).toEqual({
        template: "shadcn",
        created: templates.shadcn("src/App").filter(name => name !== "index.css"),
        kept: ["index.css"],
        css,
        identity: before,
      });
    },
  );

  // `shadcn add` writes components/ui/button.tsx. From then on the import
  // resolves, and the next run picks the Tailwind template.
  test("keeps the shadcn/ui stylesheet when a later run picks the Tailwind template", async () => {
    using dir = tempDir("create-jsx-files", {
      "src/App.tsx": `import { Button } from "@/components/ui/button";\nexport default function App() { return <Button className="flex items-center p-4">hi</Button>; }\n`,
      "src/App.css": SHADCN_CSS,
      "components/ui/button.tsx": `export function Button(props: any) { return <button {...props} />; }\n`,
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"] } } }),
    });
    const file = path.join(String(dir), "src/App.css");
    const before = identity(file);

    const { stderr, template, created } = await create(String(dir), "./src/App.tsx");

    expect({ template, css: readFileSync(file, "utf8"), identity: identity(file) }, stderr).toEqual({
      template: "tailwind",
      css: SHADCN_CSS,
      identity: before,
    });
    expect(created).not.toContain("src/App.css");
  });

  // The stylesheet on disk is bun's own, byte for byte, so the run replaces it
  // with the one that its template needs.
  test.each([
    { from: "React", to: "tailwind", css: REACT_CSS, component: tailwindApp, expected: TAILWIND_CSS },
    { from: "React", to: "shadcn", css: REACT_CSS, component: shadcnApp, expected: SHADCN_CSS },
    { from: "React + Tailwind", to: "shadcn", css: TAILWIND_CSS, component: shadcnApp, expected: SHADCN_CSS },
  ])("replaces the $from stylesheet of an earlier run: $to template", async ({ to, css, component, expected }) => {
    using dir = tempDir("create-jsx-files", { "src/App.tsx": component, "src/App.css": css });

    const { stderr, template, created } = await create(String(dir), "./src/App.tsx");

    expect({ template, css: readFileSync(path.join(String(dir), "src/App.css"), "utf8") }, stderr).toEqual({
      template: to,
      css: expected,
    });
    expect(created).toContain("src/App.css");
  });

  // A shadcn/ui run for another component leaves this root index.css. It is
  // bun's own too, so a Tailwind run for ./index.tsx replaces it.
  test("replaces the index.css of an earlier shadcn/ui run when the component is ./index.tsx", async () => {
    using dir = tempDir("create-jsx-files", { "index.tsx": tailwindApp, "index.css": SHADCN_INDEX_CSS });

    const { stderr, template, created } = await create(String(dir), "./index.tsx");

    expect({ template, css: readFileSync(path.join(String(dir), "index.css"), "utf8") }, stderr).toEqual({
      template: "tailwind",
      css: TAILWIND_CSS,
    });
    expect(created).toContain("index.css");
  });

  // In these two layouts the shadcn/ui template has two rows for one path. The second row wins.
  test.each([
    { entry: "index.tsx", stylesheet: "index.css", css: SHADCN_CSS },
    { entry: "styles/globals.tsx", stylesheet: "styles/globals.css", css: SHADCN_GLOBALS_CSS },
  ])("an empty directory and ./$entry: the second row for $stylesheet wins", async ({ entry, stylesheet, css }) => {
    using dir = tempDir("create-jsx-files", { [entry]: shadcnApp });

    const { stderr, ...result } = await create(String(dir), `./${entry}`);

    expect({ ...result, css: readFileSync(path.join(String(dir), stylesheet), "utf8") }, stderr).toEqual({
      template: "shadcn",
      created: templates.shadcn(entry.slice(0, -".tsx".length)),
      kept: [],
      css,
    });
  });

  // One path, two rows: the first row keeps bun's own Tailwind stylesheet, the second replaces it.
  test("does not call a file skipped when a later row of the template replaces it", async () => {
    using dir = tempDir("create-jsx-files", { "index.tsx": shadcnApp, "index.css": TAILWIND_CSS });

    const { stderr, created, kept } = await create(String(dir), "./index.tsx");

    expect({ kept, css: readFileSync(path.join(String(dir), "index.css"), "utf8") }, stderr).toEqual({
      kept: [],
      css: SHADCN_CSS,
    });
    expect(created).toContain("index.css");
  });

  test("--force writes bun's version of every file", async () => {
    using dir = tempDir("create-jsx-files", {
      "src/App.tsx": shadcnApp,
      "src/App.css": userCss,
      "lib/utils.ts": "/* mine */\n",
      "styles/globals.css": userCss,
      "package.json": packageJson,
    });

    const { stderr, ...result } = await create(String(dir), "./src/App.tsx", "--force");

    expect(
      {
        ...result,
        css: readFileSync(path.join(String(dir), "src/App.css"), "utf8"),
        globals: readFileSync(path.join(String(dir), "styles/globals.css"), "utf8"),
        utils: readFileSync(path.join(String(dir), "lib/utils.ts"), "utf8"),
      },
      stderr,
    ).toEqual({
      template: "shadcn",
      created: templates.shadcn("src/App"),
      kept: [],
      css: SHADCN_CSS,
      globals: SHADCN_GLOBALS_CSS,
      utils: readFileSync(path.join(projects, "react-shadcn-spa/lib/utils.ts"), "utf8"),
    });
  });

  test("writes <component>.client.tsx again when the export has another name", async () => {
    using dir = tempDir("create-jsx-files", {
      "src/App.tsx": `export function Widget() { return <div>hi</div>; }\n`,
      "src/App.client.tsx": `import { default as Component } from "./App";\n`,
    });

    const { stderr, created } = await create(String(dir), "./src/App.tsx");

    expect(created, stderr).toContain("src/App.client.tsx");
    expect(readFileSync(path.join(String(dir), "src/App.client.tsx"), "utf8")).toContain(
      `import { Widget as Component } from "./App";`,
    );
  });
});

// Windows: `bun create <component>` does not reach its install step there (see create-jsx.test.ts).
describe.concurrent.todoIf(isWindows)("bun create <component> installs the packages of its template", () => {
  const react = ["react-dom@19", "react@19"];
  const tailwind = ["bun-plugin-tailwind", "tailwindcss"];
  const shadcn = ["class-variance-authority", "clsx", "lucide-react", "tailwind-merge", "tw-animate-css"];
  const button = `import { Button } from "@/components/ui/button";\n`;

  test.each([
    { title: "no Tailwind", files: { "App.tsx": reactApp }, template: "react", install: react },
    {
      title: "Tailwind class names",
      files: { "App.tsx": tailwindApp },
      template: "tailwind",
      install: [...tailwind, ...react],
    },
    {
      title: "an import of tailwindcss only",
      files: { "App.tsx": `import "tailwindcss";\n${reactApp}` },
      template: "tailwind",
      install: [...tailwind, ...react],
    },
    {
      title: "an import of bun-plugin-tailwind only",
      files: { "App.tsx": `import "bun-plugin-tailwind";\n${reactApp}` },
      template: "tailwind",
      install: [...tailwind, ...react],
    },
    {
      title: `a stylesheet with @import "tailwindcss"`,
      files: { "App.tsx": `import "./App.css";\n${reactApp}`, "App.css": `@import "tailwindcss";\n` },
      template: "tailwind",
      install: [...tailwind, ...react],
    },
    {
      title: "a shadcn/ui component and no Tailwind class name",
      files: { "App.tsx": shadcnApp },
      template: "shadcn",
      install: [...tailwind, ...shadcn, ...react],
    },
    {
      title: "a shadcn/ui component with Tailwind class names",
      files: {
        "App.tsx": `${button}export default function App() { return <Button className="flex items-center p-4">hi</Button>; }\n`,
      },
      template: "shadcn",
      install: [...tailwind, ...shadcn, ...react],
    },
    {
      title: "a shadcn/ui component and an import of tailwindcss",
      files: { "App.tsx": `import "tailwindcss";\n${shadcnApp}` },
      template: "shadcn",
      install: [...tailwind, ...shadcn, ...react],
    },
  ])("$title", async ({ files, template, install }) => {
    using dir = tempDir("create-jsx-install", files);

    const result = await createAndReadInstall(String(dir), "./App.tsx");

    expect({ template: result.template, install: result.install.toSorted() }, result.stderr).toEqual({
      template,
      install: install.toSorted(),
    });
  });

  // The packages that a generated file names: its imports, and the plugins of bunfig.toml.
  function packagesIn(name: string, content: string): string[] {
    const specifiers = name.endsWith(".toml")
      ? (Bun.TOML.parse(content) as { serve: { static: { plugins: string[] } } }).serve.static.plugins
      : name.endsWith(".css")
        ? Array.from(content.matchAll(/@import\s+(?:url\()?"([^"]+)"/g), match => match[1])
        : /\.tsx?$/.test(name)
          ? new Bun.Transpiler({ loader: "tsx" }).scanImports(content).map(imported => imported.path)
          : [];
    const packages = specifiers
      .filter(specifier => !/^(\.|@\/|node:|bun$|bun:)/.test(specifier))
      .map(specifier =>
        specifier
          .split("/")
          .slice(0, specifier.startsWith("@") ? 2 : 1)
          .join("/"),
      );
    return [...new Set(packages)].sort();
  }

  const client = ["react", "react-dom"];
  test.each([
    { template: "react", component: reactApp, names: { "App.client.tsx": client } },
    {
      template: "tailwind",
      component: tailwindApp,
      names: {
        "App.build.ts": ["bun-plugin-tailwind"],
        "App.css": ["tailwindcss"],
        "App.client.tsx": client,
        "bunfig.toml": ["bun-plugin-tailwind"],
      },
    },
    {
      template: "shadcn",
      component: shadcnApp,
      names: {
        "lib/utils.ts": ["clsx", "tailwind-merge"],
        "App.build.ts": ["bun-plugin-tailwind"],
        "App.client.tsx": client,
        "styles/globals.css": ["tailwindcss", "tw-animate-css"],
        "bunfig.toml": ["bun-plugin-tailwind"],
      },
    },
  ] as const)(
    "the $template template installs every package that its files name",
    async ({ template, component, names }) => {
      using dir = tempDir("create-jsx-install", { "App.tsx": component });

      const result = await createAndReadInstall(String(dir), "./App.tsx");

      const installed = result.install.map(name => name.replace(/(?!^)@.*$/, ""));
      const named = result.created
        .map(name => [name, packagesIn(name, readFileSync(path.join(String(dir), name), "utf8"))] as const)
        .filter(([, needs]) => needs.length > 0);
      expect(
        {
          template: result.template,
          files: result.created,
          // Pinned, so that the test cannot pass because `packagesIn` found nothing.
          named: Object.fromEntries(named),
          notInstalled: named.flatMap(([, needs]) => needs).filter(needs => !installed.includes(needs)),
        },
        result.stderr,
      ).toEqual({ template, files: templates[template]("App"), named: names, notInstalled: [] });
    },
  );
});

function normalizeHTMLFn(development: boolean = true) {
  return (html: string) =>
    html
      .split("\n")
      .map(line => {
        // First trim the line
        const trimmed = line.trim();
        if (!trimmed) return "";

        if (!development) {
          // Replace chunk hashes in stylesheet and script tags
          return trimmed.replace(
            /<(link rel="stylesheet" crossorigin="" href|script type="module" crossorigin="" src)="\/chunk-[a-zA-Z0-9]+\.(css|js)("><\/script>|">)/g,
            (_, tagStart, ext) => {
              if (ext === "css") {
                return `<${tagStart}="/chunk-[HASH].css">`;
              }
              return `<${tagStart}="/chunk-[HASH].js"></script>`;
            },
          );
        }
        console.log(trimmed);
        // In development mode, replace non-deterministic generation IDs
        return trimmed
          .replace(/\/_bun\/client\/(.*?-[a-z0-9]{8})[a-z0-9]{8}\.js/gm, "/_bun/client/$1[NONDETERMINISTIC].js")
          .replace(/\/_bun\/asset\/[a-z0-9]{16}\.[a-z]+/gm, "/_bun/asset/[ASSET_HASH].css");
      })
      .filter(Boolean)
      .join("\n")
      .trim();
}
