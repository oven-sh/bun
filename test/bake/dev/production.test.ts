import { describe, expect, test } from "bun:test";
import { existsSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import path from "path";
import { minimalFramework, tempDirWithBakeDeps } from "../bake-harness";

const normalizePath = (path: string) => (process.platform === "win32" ? path.replaceAll("\\", "/") : path);
const platformPath = (path: string) => (process.platform === "win32" ? path.replaceAll("/", "\\") : path);

/**
 * Production build tests
 */
describe("production", () => {
  test("works with sourcemaps - error thrown in React component", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-sourcemap", {
      "src/index.tsx": `export default { app: { framework: "react" } };`,
      "pages/index.tsx": `export default function IndexPage() {
  throw new Error("oh no!");
  return <div>Hello World</div>;
}`,
      "package.json": JSON.stringify({
        "name": "test-app",
        "version": "1.0.0",
        "devDependencies": {
          "react": "^18.0.0",
          "react-dom": "^18.0.0",
        },
      }),
    });

    // Run the build command
    const {
      exitCode: buildExitCode,
      stdout: buildStdout,
      stderr: buildStderr,
    } = await Bun.$`${bunExe()} build --app ./src/index.tsx`.cwd(dir).throws(false);

    // The build should fail due to the runtime error during SSG
    expect(buildExitCode).toBe(1);

    // Check that the error message shows the proper source location
    expect(buildStderr.toString()).toContain("throw new Error");
    expect(buildStderr.toString()).toContain("oh no!");
  });

  test("import.meta properties are inlined in production build", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-import-meta", {
      "src/index.tsx": `export default { 
        app: { 
          framework: "react",
        } 
      };`,
      "pages/index.tsx": `
export default function IndexPage() {
  const metaInfo = {
    dir: import.meta.dir,
    dirname: import.meta.dirname,
    file: import.meta.file,
    path: import.meta.path,
    url: import.meta.url,
  };
  
  return (
    <div>
      <h1>Import Meta Test</h1>
      <pre>{JSON.stringify(metaInfo, null, 2)}</pre>
      <div id="meta-data" style={{display: 'none'}}>{JSON.stringify(metaInfo)}</div>
    </div>
  );
}
`,
      "pages/api/test.tsx": `
export default function TestPage() {
  const values = [
    "dir=" + import.meta.dir,
    "dirname=" + import.meta.dirname,
    "file=" + import.meta.file,
    "path=" + import.meta.path,
    "url=" + import.meta.url,
  ];
  
  return (
    <div>
      <h1>API Test</h1>
      <pre>{values.join("\\n")}</pre>
      <div id="api-meta-data" style={{display: 'none'}}>{values.join("|")}</div>
    </div>
  );
}
`,
    });

    // Run the build command
    const buildProc = await Bun.$`${bunExe()} build --app ./src/index.tsx --outdir ./dist`
      .cwd(dir)
      .env(bunEnv)
      .throws(false);

    expect(buildProc.exitCode).toBe(0);

    // Check that the build output contains the generated files
    const distFiles = await Bun.$`ls -la dist/`.cwd(dir).text();
    expect(distFiles).toContain("index.html");
    expect(distFiles).toContain("_bun");

    // In production SSG, the import.meta values are inlined during build time
    // and rendered into the static HTML. The values should appear in the HTML output.

    // Check the generated static HTML files
    const indexHtml = await Bun.file(path.join(dir, "dist", "index.html")).text();
    const apiTestHtml = await Bun.file(path.join(dir, "dist", "api", "test", "index.html")).text();

    // The HTML output should contain the rendered import.meta values
    // Check for the presence of the expected values in the HTML

    // For the index page, check that it contains the expected file paths
    expect(indexHtml).toContain("index.tsx");
    expect(indexHtml).toContain("pages");

    // Check if the HTML contains evidence of import.meta values being used
    // The exact format might be HTML-escaped, so we check for key patterns
    const hasIndexPath =
      indexHtml.includes("pages/index.tsx") ||
      indexHtml.includes("pages&#x2F;index.tsx") ||
      indexHtml.includes("pages\\index.tsx");
    expect(hasIndexPath).toBe(true);

    // For the API test page
    expect(apiTestHtml).toContain("test.tsx");
    expect(apiTestHtml).toContain("pages");

    const hasApiPath =
      apiTestHtml.includes("pages/api/test.tsx") ||
      apiTestHtml.includes("pages&#x2F;api&#x2F;test.tsx") ||
      apiTestHtml.includes("pages\\api\\test.tsx");
    expect(hasApiPath).toBe(true);
  });

  test("import.meta properties are inlined in catch-all routes during production build", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-catch-all", {
      "src/index.tsx": `export default { 
        app: { 
          framework: "react",
        } 
      };`,
      "pages/blog/[...slug].tsx": `
export default function BlogPost({ params }) {
  const slug = params.slug || [];
  
  const metaInfo = {
    file: import.meta.file,
    dir: import.meta.dir,
    path: import.meta.path,
    url: import.meta.url,
    dirname: import.meta.dirname,
  };
  
  return (
    <article>
      <h1>Blog Post: {slug.join(' / ')}</h1>
      <p>You are reading: {slug.length === 0 ? 'the blog index' : slug.join('/')}</p>
      <div id="blog-meta" data-file={metaInfo.file} data-dir={metaInfo.dir} data-path={metaInfo.path}>
        <pre>{JSON.stringify(metaInfo, null, 2)}</pre>
      </div>
    </article>
  );
}

export async function getStaticPaths() {
  return {
    paths: [
      { params: { slug: ['2024', 'hello-world'] } },
      { params: { slug: ['2024', 'tech', 'bun-framework'] } },
      { params: { slug: ['tutorials', 'getting-started'] } },
    ],
    fallback: false,
  };
}
`,
      "pages/docs/[...path].tsx": `
export default function DocsPage({ params }) {
  const path = params.path || [];
  
  return (
    <div>
      <h1>Documentation</h1>
      <nav aria-label="Breadcrumb">
        <ol>
          <li>Docs</li>
          {path.map((segment, i) => (
            <li key={i}>{segment}</li>
          ))}
        </ol>
      </nav>
      <div id="docs-content">
        <p>Reading docs at: /{path.join('/')}</p>
        <div id="docs-meta" style={{display: 'none'}}>
          <span data-file={import.meta.file}></span>
          <span data-dir={import.meta.dir}></span>
          <span data-path={import.meta.path}></span>
          <span data-url={import.meta.url}></span>
        </div>
      </div>
    </div>
  );
}

export async function getStaticPaths() {
  return {
    paths: [
      { params: { path: ['api', 'reference'] } },
      { params: { path: ['guides', 'advanced', 'optimization'] } },
      { params: { path: [] } }, // docs index
    ],
    fallback: false,
  };
}
`,
      "pages/docs/getting-started.tsx": `
export default function GettingStarted() {
  return (
    <div>
      <h1>Getting Started</h1>
      <p>This is a static page, not a catch-all route.</p>
      <div id="static-meta" style={{display: 'none'}}>
        <span data-file={import.meta.file}></span>
        <span data-path={import.meta.path}></span>
      </div>
    </div>
  );
}
`,
    });

    console.error("DIR", dir);

    // Run the build command
    const buildProc = await Bun.$`${bunExe()} build --app ./src/index.tsx --outdir ./dist`
      .cwd(dir)
      .env(bunEnv)
      .throws(false);

    expect(buildProc.exitCode).toBe(0);

    // Check that the build output contains the generated files
    const htmlFiles = Array.from(new Bun.Glob("dist/**/*.html").scanSync(dir))
      .sort()
      .map(p => normalizePath(p));

    // Should have generated all the static paths
    // Note: React's routing may flatten the paths
    expect(htmlFiles).toContain("dist/blog/2024/hello-world/index.html");
    expect(htmlFiles).toContain("dist/blog/2024/tech/bun-framework/index.html");
    expect(htmlFiles).toContain("dist/blog/tutorials/getting-started/index.html");
    expect(htmlFiles).toContain("dist/docs/api/reference/index.html");
    expect(htmlFiles).toContain("dist/docs/guides/advanced/optimization/index.html");
    expect(htmlFiles).toContain("dist/docs/index.html");
    expect(htmlFiles).toContain("dist/docs/getting-started/index.html");

    // Check blog post with multiple segments
    const blogPostHtml = await Bun.file(
      path.join(dir, "dist", "blog", "2024", "tech", "bun-framework", "index.html"),
    ).text();

    // Verify the content is rendered (may include HTML comments)
    expect(blogPostHtml).toContain("Blog Post:");
    expect(blogPostHtml).toContain("2024 / tech / bun-framework");
    expect(blogPostHtml).toContain("You are reading:");
    expect(blogPostHtml).toContain("2024/tech/bun-framework");

    // Check that import.meta values are inlined in the HTML
    expect(blogPostHtml).toContain('data-file="[...slug].tsx"');
    expect(blogPostHtml).toContain("data-dir=");
    expect(blogPostHtml).toContain(platformPath('/pages/blog"')); // The full path will include the temp directory
    expect(blogPostHtml).toContain("data-path=");
    expect(blogPostHtml).toContain(platformPath('/pages/blog/[...slug].tsx"'));

    // Check docs catch-all route
    const docsHtml = await Bun.file(
      path.join(dir, "dist", "docs", "guides", "advanced", "optimization", "index.html"),
    ).text();

    expect(docsHtml).toContain("Reading docs at:");
    expect(docsHtml).toContain("guides/advanced/optimization");
    expect(docsHtml).toContain('data-file="[...path].tsx"');
    expect(docsHtml).toContain(platformPath('/pages/docs/[...path].tsx"'));

    // Check that the static getting-started page uses its own file name, not the catch-all
    const staticHtml = await Bun.file(path.join(dir, "dist", "docs", "getting-started", "index.html")).text();

    expect(staticHtml).toContain("Getting Started");
    expect(staticHtml).toContain("This is a static page");
    expect(staticHtml).toContain('data-file="getting-started.tsx"');
    expect(staticHtml).toContain(platformPath('/pages/docs/getting-started.tsx"'));
    expect(staticHtml).not.toContain("[...path].tsx");

    // Verify that import.meta values are consistent across all catch-all instances
    const blogIndex = await Bun.file(
      path.join(dir, "dist", "blog", "tutorials", "getting-started", "index.html"),
    ).text();
    expect(blogIndex).toContain('data-file="[...slug].tsx"');
    expect(blogIndex).toContain(platformPath('/pages/blog/[...slug].tsx"'));
  });

  test("params are collected from the page's parent routes too", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-nested-params", {
      "src/index.tsx": `export default { app: { framework: "react" } };`,
      "pages/[category]/[id].tsx": `
export default function Item({ params }) {
  return <p>{params.category + "/" + params.id}</p>;
}

export async function getStaticPaths() {
  return {
    paths: [
      { params: { category: "tech", id: "bun" } },
      { params: { category: "news", id: "release" } },
    ],
  };
}
`,
    });

    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./src/index.tsx --outdir ./dist`
      .cwd(dir)
      .env(bunEnv)
      .throws(false);
    expect(stderr.toString()).not.toContain("error:");
    expect(exitCode).toBe(0);

    const htmlFiles = Array.from(new Bun.Glob("dist/**/*.html").scanSync(dir))
      .sort()
      .map(p => normalizePath(p));
    expect(htmlFiles).toEqual(["dist/news/release/index.html", "dist/tech/bun/index.html"]);
    expect(await Bun.file(path.join(dir, "dist", "tech", "bun", "index.html")).text()).toContain("tech/bun");
  });

  test("optional catch-all routes are rejected", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-optional-catch-all", {
      "src/index.tsx": `export default { app: { framework: "react" } };`,
      "pages/docs/[[...slug]].tsx": `
export default function Docs() {
  return <p>docs</p>;
}
`,
    });

    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./src/index.tsx --outdir ./dist`
      .cwd(dir)
      .env(bunEnv)
      .throws(false);
    expect(stderr.toString()).toContain("catch-all routes are not supported in static site generation");
    expect(exitCode).toBe(1);
  });

  test("two pages resolving to the same route are reported", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-route-collision", {
      "src/index.tsx": `export default { app: { framework: "react" } };`,
      "pages/about.tsx": `export default function About() { return <p>about</p>; }`,
      "pages/about/index.tsx": `export default function About() { return <p>about</p>; }`,
    });

    const { stderr } = await Bun.$`${bunExe()} build --app ./src/index.tsx --outdir ./dist`
      .cwd(dir)
      .env(bunEnv)
      .throws(false);
    expect(stderr.toString()).toContain("Multiple pages matching the same route pattern is ambiguous");
  });

  // The bundler has no transform for these modules yet. The build used to abort
  // in the parser instead of reporting the file.
  test.concurrent.each([
    ["with a semicolon", `"use server";\nexport async function save() {\n  return "saved";\n}\n`],
    ["without a semicolon", `'use server'\nexport async function save() {\n  return "saved";\n}\n`],
  ])('a "use server" module is a build error (%s)', async (_, actions) => {
    using dir = tempDir("bake-production-use-server", {
      "app.ts": `export default { app: { framework: ${JSON.stringify(minimalFramework)} } };`,
      "routes/index.ts": `
import "../actions";
export default function () {
  return new Response("Hello");
}
`,
      "actions.ts": actions,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--app", "./app.ts", "--outdir", "./dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain('error: "use server" is not supported yet');
    expect(normalizePath(stderr)).toContain("/actions.ts:1:1");
    expect(existsSync(path.join(String(dir), "dist"))).toBe(false);
    expect(exitCode).toBe(1);
  });

  test.concurrent("a style sheet links to no source map, because none is written", async () => {
    const router = { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" };
    const app = { framework: { fileSystemRouterTypes: [router] }, bundlerOptions: { server: { sourcemap: "linked" } } };
    using dir = tempDir("bake-production-css-map", {
      "app.ts": `export default ${JSON.stringify({ app })};`,
      "server.ts": `export const render = () => {}, prerender = () => ({ files: { "/index.html": "" } });`,
      "routes/index.ts": `import "../a.css"; export default () => {};`,
      "a.css": `a { top: 0 }`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--app", "./app.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(exitCode, stderr).toBe(0);
    const [css] = new Bun.Glob("dist/**/*.css").scanSync({ cwd: String(dir), absolute: true });
    expect(await Bun.file(css).text()).not.toContain("sourceMappingURL");
  });

  test.concurrent.each([
    ["resolves", `build.onLoad({ filter: /index\\.ts$/ }, () => { throw new Error("from the plugin"); });`],
    ["rejects", `throw new Error("from the plugin");`],
  ])("waits for a plugin setup() that %s later", async (_, later) => {
    using dir = tempDir("bake-production-async-setup", {
      "app.ts": `
        const plugin = { name: "p", async setup(build) { await new Promise(setImmediate); ${later} } };
        export default { app: { framework: ${JSON.stringify(minimalFramework)}, plugins: [plugin] } };
      `,
      "routes/index.ts": `export default () => new Response("Hello");`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--app", "./app.ts", "--outdir", "./dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("error: from the plugin");
    expect(exitCode).toBe(1);
  });

  test.concurrent("source phase imports run on both sides, and only the file of the client is public", async () => {
    const router = {
      root: "routes",
      style: "nextjs-pages",
      serverEntryPoint: "./server.ts",
      clientEntryPoint: "./client.ts",
    };
    using dir = tempDir("bake-production-source-phase", {
      "client.ts": `import source empty from "./empty.wasm"; console.log(empty instanceof WebAssembly.Module);`,
      "empty.wasm": "\0asm\x01\0\0\0",
      "app.ts": `export default { app: { framework: ${JSON.stringify({ fileSystemRouterTypes: [router] })} } };`,
      "server.ts": `export const prerender = async meta => ({ files: { "/index.html": await meta.pageModule.default() } });`,
      "routes/index.ts": `
        import source add from "../add.wasm";
        export default async () =>
          [new WebAssembly.Instance(add).exports.add(3, 4), add === (await import.source("../add.wasm"))].join();
      `,
      // (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
      "add.wasm": Buffer.from("AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=", "base64"),
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--app", "./app.ts", "--outdir", "./dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "inherit",
    });
    const exitCode = await proc.exited;
    const dist = path.join(String(dir), "dist");
    expect(await Bun.file(path.join(dist, "index.html")).text()).toBe("7,true");
    const outputs = (pattern: string) => [...new Bun.Glob(pattern).scanSync({ cwd: dist, absolute: true })];
    expect(outputs("**/*.wasm").map(file => Bun.file(file).size)).toEqual([8]);
    expect(await Bun.$`${bunExe()} ${outputs("**/*.js")}`.env(bunEnv).text()).toBe("true\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("functions are not restructured", async () => {
    const fileSystemRouterTypes = [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }];
    using dir = tempDir("bake-production-function-text", {
      "app.ts": `export default { app: { framework: ${JSON.stringify({ fileSystemRouterTypes })} } };`,
      "server.ts": `export const prerender = meta => ({ files: { "/index.html": meta.pageModule.default } });`,
      "routes/index.ts": `export default String(() => { if (first) second(); });`,
    });

    const { stderr, exitCode } = await Bun.$`${bunExe()} build --app ./app.ts`
      .env(bunEnv)
      .cwd(String(dir))
      .quiet()
      .nothrow();
    expect({ stderr: String(stderr), exitCode }).toMatchObject({ exitCode: 0 });
    expect(await Bun.file(path.join(String(dir), "dist/index.html")).text()).toBe("()=>{if(first)second()}");
  });

  // The loader of a production build takes one level of imports per turn, so the chunk with the shorter way down
  // finishes first. page1 needs three chunks, one of which imports another. It finishes before page4 because its own
  // chunk imports all three: a server chunk here keeps every import of the chunks that it needs.
  test.concurrent("two pending import()s finish in the order of their chunks", async () => {
    const fileSystemRouterTypes = [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }];
    const page = `import { a } from "./first.ts"; import { b } from "./second.ts"; order.push("page" + a + b);`;
    using dir = tempDir("bake-production-pending-imports", {
      "app.ts": `export default { app: { framework: ${JSON.stringify({ fileSystemRouterTypes })} } };`,
      "server.ts": `export const prerender = async meta => ({ files: { "/index.html": await meta.pageModule.default() } });`,
      "routes/index.ts": `
        export default async () => {
          globalThis.order = [];
          await Promise.all([import("../lib/page1.ts"), import("../lib/page4.ts")]);
          globalThis.others = () => [import("../lib/page2.ts"), import("../lib/page3.ts"), import("../lib/page5.ts")];
          return order.join(" ");
        };
      `,
      "lib/page1.ts": page,
      "lib/page2.ts": page,
      "lib/page3.ts": `import { c } from "./leaf.ts"; order.push("page3:" + c);`,
      "lib/page4.ts": `import { d } from "./other.ts"; order.push("page4:" + d);`,
      "lib/page5.ts": `import { d } from "./other.ts"; order.push("page5:" + d);`,
      "lib/first.ts": `order.push("first"); export const a = 1;`,
      "lib/second.ts": `import { c } from "./leaf.ts"; order.push("second"); export const b = c + 1;`,
      "lib/leaf.ts": `order.push("leaf"); export const c = 2;`,
      "lib/other.ts": `order.push("other"); export const d = 4;`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--app", "./app.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    expect(await Bun.file(path.join(String(dir), "dist/index.html")).text()).toBe(
      "leaf first second page13 other page4:4",
    );
  });

  // A production build has no client references without a separate SSR graph.
  // The build used to abort instead of reporting the file: in the parser when it
  // wraps an exported value, and in the linker when it has nothing to wrap.
  test.concurrent('each query makes a "use client" module of its own', async () => {
    const framework = {
      fileSystemRouterTypes: [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }],
      serverComponents: { ...minimalFramework.serverComponents!, separateSSRGraph: true },
    };
    using dir = tempDir("bake-production-use-client-query", {
      "app.ts": `export default { app: { framework: ${JSON.stringify(framework)} } };`,
      "server.ts": `export const prerender = meta => ({ files: { "/index.html": meta.pageModule.default() } });`,
      "routes/index.ts": `
        import { Button as a } from "../Button.ts?a";
        import { Button as b } from "../Button.ts?b";
        export default () => new Set([a.file, b.file]).size + " " + a.uid;
      `,
      "Button.ts": `"use client";\nexport function Button() {}`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--app", "./app.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    expect(await Bun.file(path.join(String(dir), "dist/index.html")).text()).toBe("2 Button");
  });

  test.concurrent.each([
    ["an exported function", `export function Button() {}`],
    ["an export clause", `function Button() {}\nexport { Button };`],
  ])('a "use client" module without a separate SSR graph is a build error (%s)', async (_, exports) => {
    const framework = {
      ...minimalFramework,
      serverComponents: { ...minimalFramework.serverComponents!, separateSSRGraph: false },
    };
    using dir = tempDir("bake-production-use-client-single-graph", {
      "app.ts": `export default { app: { framework: ${JSON.stringify(framework)} } };`,
      "routes/index.ts": `
import { Button } from "../components/Button";
export default function () {
  return new Response("Hello, " + typeof Button);
}
`,
      "components/Button.ts": `"use client";\n${exports}\n`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--app", "./app.ts", "--outdir", "./dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(
      `error: "use client" is not supported yet in a production build unless 'framework.serverComponents.separateSSRGraph' is true`,
    );
    expect(normalizePath(stderr)).toContain("/components/Button.ts:1:1");
    expect(existsSync(path.join(String(dir), "dist"))).toBe(false);
    expect(exitCode).toBe(1);
  });

  test.concurrent("--css-target applies", async () => {
    using dir = tempDir("bake-production-css-target", {
      "server.ts": `
        export function render() { return new Response("ok"); }
        export function prerender() { return { files: { "/index.html": "ok" } }; }
      `,
      "routes/index.ts": `import "../a.css"; export default () => new Response("ok");`,
      "a.css": `.a { .b { color: lab(50% 20 30) } }`,
      "app.ts": `
        const fsr = { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" };
        export default { app: { framework: { fileSystemRouterTypes: [fsr] } } };
      `,
    });
    const build = (target: string) =>
      Bun.$`${bunExe()} build --app ./app.ts --css-target=${target}`.cwd(String(dir)).env(bunEnv).quiet().throws(false);

    const invalid = await build("netscape4");
    expect(invalid.stderr.toString()).toContain('Invalid --css-target "netscape4"');
    expect(invalid.exitCode).toBe(1);

    const { exitCode } = await build("chrome90");
    const sheets = [...new Bun.Glob("dist/**/*.css").scanSync({ cwd: String(dir), absolute: true })];
    expect(await Promise.all(sheets.map(sheet => Bun.file(sheet).text()))).toEqual([
      ".a .b{color:#a16945;color:lab(50% 20 30)}\n",
    ]);
    expect(exitCode).toBe(0);
  });

  describe.each([
    [[], ".a{width:-webkit-fill-available;width:-moz-available;width:stretch}.a .b{color:lab(50% 20 30)}\n"],
    [
      ["--css-target=chrome90"],
      ".a{width:-webkit-fill-available;width:stretch}.a .b{color:#a16945;color:lab(50% 20 30)}\n",
    ],
  ])("a style sheet is one file for the browser: %j", (flags, expected) => {
    const css = `import "./a.css";`;
    test.concurrent.each([
      ["a route", { route: css }],
      ["the client entry point", { entry: css }],
      ['a "use client" file', { component: css }],
      ["all of them", { route: css, entry: css, component: css }],
      ["two files with the same content", { route: `import "./same.css";`, entry: css }],
    ])("from %s", async (_, { route, entry = "", component = "" }: Record<string, string>) => {
      using dir = tempDir("bake-production-css-graphs", {
        "server.ts": `
          export function render() { return new Response("ok"); }
          export function prerender(meta) { return { files: { "/index.html": JSON.stringify(meta.styles) } }; }
          export function registerClientReference(value) { return value; }
        `,
        "client.ts": `${entry} export {};`,
        "component.ts": `"use client"; ${component} export const C = 1;`,
        "page.ts": `${route ?? ""} export { C } from "./component.ts";`,
        "routes/index.ts": `import { C } from "../page.ts"; export default () => new Response(typeof C);`,
        "a.css": `.a { width: stretch; .b { color: lab(50% 20 30) } }`,
        "same.css": `.a { width: stretch; .b { color: lab(50% 20 30) } }`,
        "app.ts": `
          const fsr = { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts", clientEntryPoint: "./client.ts" };
          const serverComponents = {
            separateSSRGraph: true,
            serverRuntimeImportSource: "./server.ts",
            serverRegisterClientReferenceExport: "registerClientReference",
          };
          export default { app: { framework: { fileSystemRouterTypes: [fsr], serverComponents } } };
        `,
      });
      const { exitCode } = await Bun.$`${bunExe()} build --app ./app.ts ${flags}`
        .cwd(String(dir))
        .env(bunEnv)
        .quiet()
        .throws(false);
      const dist = path.join(String(dir), "dist");
      const sheets = [...new Bun.Glob("**/*.css").scanSync(dist)];
      expect(await Promise.all(sheets.map(sheet => Bun.file(path.join(dist, sheet)).text()))).toEqual([expected]);
      if (route) expect(await Bun.file(path.join(dist, "index.html")).json()).toEqual(["/" + normalizePath(sheets[0])]);
      expect(exitCode).toBe(0);
    });
  });

  test.concurrent("style sheets that differ only in an asset from a plugin are two files", async () => {
    const page = `import "./style.css"; export default () => new Response("ok");`;
    const css = `.hero { background: url(./hero.png) }`;
    using dir = tempDir("bake-production-css-plugin-asset", {
      "server.ts": `
        export function render() { return new Response("ok"); }
        export function prerender(meta) { return { files: { "/index.html": meta.styles[0] } }; }
      `,
      "routes/a/index.ts": page,
      "routes/a/style.css": css,
      "routes/a/hero.png": Buffer.alloc(200_000, "a"),
      "routes/b/index.ts": page,
      "routes/b/style.css": css,
      "routes/b/hero.png": Buffer.alloc(200_000, "b"),
      "app.ts": `
        const fsr = { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" };
        const setup = build =>
          build.onLoad({ filter: /\\.png$/ }, async args => ({ contents: await Bun.file(args.path).bytes(), loader: "file" }));
        export default { app: { framework: { fileSystemRouterTypes: [fsr] }, plugins: [{ name: "png", setup }] } };
      `,
    });
    const { exitCode } = await Bun.$`${bunExe()} build --app ./app.ts`
      .cwd(String(dir))
      .env(bunEnv)
      .quiet()
      .throws(false);
    const read = (file: string) => Bun.file(path.join(String(dir), "dist", file)).text();
    const image = async (route: string) => {
      const sheet = await read(await read(`${route}/index.html`));
      return (await read("_bun/" + sheet.match(/([\w-]+\.png)/)![1]))[0];
    };
    expect([await image("a"), await image("b")]).toEqual(["a", "b"]);
    expect(exitCode).toBe(0);
  });

  test('a framework entry point that a "browser" map disables is reported', async () => {
    using dir = tempDir("bake-production-disabled-entry", {
      "package.json": JSON.stringify({ name: "app", browser: { "./client.ts": false } }),
      "client.ts": `export {};`,
      "server.ts": `export function render() { return new Response("ok"); }`,
      "routes/index.ts": `export default () => new Response("ok");`,
      "app.ts": `
        const fsr = { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts", clientEntryPoint: "./client.ts" };
        export default { app: { framework: { fileSystemRouterTypes: [fsr] } } };
      `,
    });

    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./app.ts`
      .cwd(String(dir))
      .env(bunEnv)
      .throws(false);
    expect(stderr.toString()).toContain("Failed to resolve './client.ts' for framework (client side entrypoint)");
    expect(exitCode).toBe(1);
  });

  test("builds a framework without server components and keeps its client entry point", async () => {
    using dir = tempDir("bake-production-custom-framework", {
      "client.ts": `console.log("client loaded");`,
      "server.ts": `
        export function render(req, meta) {
          return new Response(String(meta.pageModule.default()));
        }
        export async function prerender(meta) {
          const scripts = meta.modules.map(m => '<script type="module" src="' + m + '"></script>').join("");
          return { files: { "index.html": "<body>" + meta.pageModule.default() + scripts + "</body>" } };
        }
      `,
      "routes/index.ts": `export default () => "homepage";`,
      "app.ts": `
        const fsr = { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts", clientEntryPoint: "./client.ts" };
        export default { app: { framework: { fileSystemRouterTypes: [fsr] } } };
      `,
    });

    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./app.ts`
      .cwd(String(dir))
      .env(bunEnv)
      .throws(false);
    const html = await Bun.file(path.join(String(dir), "dist", "index.html"))
      .text()
      .catch(() => stderr.toString());
    expect(html).toContain("homepage");
    const script = html.match(/<script type="module" src="\/([^"]*_bun[^"]*\.js)"><\/script>/);
    expect(script).toBeTruthy();
    expect(existsSync(path.join(String(dir), "dist", script![1]))).toBe(true);
    expect(exitCode).toBe(0);
  });

  test("fails the build for a route file with an invalid name", async () => {
    using dir = tempDir("bake-production-invalid-route", {
      "app.ts": `export default { app: { framework: ${JSON.stringify(minimalFramework)} } };`,
      "routes/index.ts": `export default () => new Response("index");`,
      "routes/[oops.ts": `export default () => new Response("oops");`,
    });

    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./app.ts`
      .cwd(String(dir))
      .env(bunEnv)
      .throws(false);
    expect(stderr.toString()).toContain('"routes/[oops.ts" is not a valid route');
    expect(existsSync(path.join(String(dir), "dist"))).toBe(false);
    expect(exitCode).toBe(1);
  });

  const appWithDnsQueryInFlight = `
    import dns from "node:dns";
    const silent = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    dns.setServers(["127.0.0.1:" + silent.port]);
    dns.promises.resolve4("never-answered.invalid").catch(() => {});
    export default { app: { framework: ${JSON.stringify(minimalFramework)} } };
  `;

  test("a build that fails with a DNS query in flight reports its error", async () => {
    using dir = tempDir("bake-production-dns-in-flight", {
      "app.ts": appWithDnsQueryInFlight,
      "routes/index.ts": `export default () => new Response("index");`,
      "dist": "not a directory",
    });

    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./app.ts`
      .cwd(String(dir))
      .env(bunEnv)
      .throws(false);
    expect(stderr.toString()).toContain("ENOTDIR");
    expect(exitCode).toBe(1);
  });

  test("a build without routes exits cleanly with a DNS query in flight", async () => {
    using dir = tempDir("bake-production-dns-in-flight-ok", {
      "app.ts": appWithDnsQueryInFlight,
    });

    const { exitCode, stdout } = await Bun.$`${bunExe()} build --app ./app.ts`
      .cwd(String(dir))
      .env(bunEnv)
      .throws(false);
    expect(stdout.toString()).toBe("done\n");
    expect(exitCode).toBe(0);
  });

  test("builds for production under NODE_ENV=development", async () => {
    using dir = tempDir("bake-production-node-env", {
      "server.ts": `
        export function render() {}
        export const prerender = meta => ({ files: { "index.html": meta.pageModule.default() } });
      `,
      "routes/index.tsx": `export default () => process.env.NODE_ENV + " " + <a />;`,
      "node_modules/react/jsx-runtime.js": `export const jsx = () => "jsx";`,
      "node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = () => "jsxDEV";`,
      "app.ts": `
        const fsr = { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" };
        export default { app: { framework: { fileSystemRouterTypes: [fsr] } } };
      `,
    });

    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./app.ts`
      .cwd(String(dir))
      .env({ ...bunEnv, NODE_ENV: "development" })
      .throws(false);
    const html = await Bun.file(path.join(String(dir), "dist", "index.html"))
      .text()
      .catch(() => stderr.toString());
    expect(html).toBe("production jsx");
    expect(exitCode).toBe(0);
  });

  test("handles build with no pages directory without crashing", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-no-pages", {
      "app.ts": `export default { app: { framework: "react" } };`,
      "package.json": JSON.stringify({
        "name": "test-app",
        "version": "1.0.0",
        "devDependencies": {
          "react": "^18.0.0",
          "react-dom": "^18.0.0",
        },
      }),
    });

    // Run the build command - should not crash even with no pages
    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./app.ts`.cwd(dir).throws(false);

    // The build should complete successfully (or fail gracefully, not crash)
    // We're testing that it doesn't crash with the StringBuilder assertion
    expect(exitCode).toBeDefined();

    // If it fails, it should be a graceful failure, not a crash
    if (exitCode !== 0) {
      expect(stderr.toString()).not.toContain("reached unreachable code");
      expect(stderr.toString()).not.toContain("assert(this.cap > 0)");
    }
  });

  test.concurrent.each([
    [{}, []],
    [{ NODE_ENV: "development" }, []],
    [{ NODE_ENV: "test" }, []],
    [{ BUN_ENV: "development" }, []],
    [{}, ['--define=process.env.NODE_ENV="development"']],
  ])("has .env.production under %j with %j", async (env, flags) => {
    using dir = tempDir("bake-production-env-files", {
      ".env.development": "FROM=development\n",
      ".env.production": "FROM=production\n",
      ".env.test": "FROM=test\n",
      "server.ts": `
        export function render() {}
        export const prerender = meta => ({ files: { "index.html": meta.pageModule.default() } });
      `,
      "macro.ts": `export const seen = () => Bun.env.NODE_ENV + " " + Bun.env.FROM;`,
      "routes/index.ts": `
        import { seen } from "../macro.ts" with { type: "macro" };
        const whileRendering = () => Bun.env.NODE_ENV + " " + Bun.env.FROM;
        export default () => [process.env.NODE_ENV, whileRendering(), seen()].join();
      `,
      "app.ts": `
        const fsr = { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" };
        export default { app: { framework: { fileSystemRouterTypes: [fsr] } } };
      `,
    });

    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./app.ts ${flags}`
      .cwd(String(dir))
      .env({ ...bunEnv, FROM: undefined, ...env })
      .throws(false);
    const html = await Bun.file(path.join(String(dir), "dist", "index.html"))
      .text()
      .catch(() => stderr.toString());
    expect(html).toBe("production,production production,production production");
    expect(exitCode).toBe(0);
  });

  test("client-side component with default import should work", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-client-import", {
      "src/index.tsx": `export default { app: { framework: "react" } };`,
      "pages/index.tsx": `import Client from "../components/Client";

export default function IndexPage() {
  return (
    <div>
      <title>LMAO</title>Hello World
      <Client />
    </div>
  );
}`,
      "components/Client.tsx": `"use client";

export default function Client() {
  console.log("Client-side!");
  return <div>Hello World</div>;
}`,
      "package.json": JSON.stringify({
        "name": "test-app",
        "version": "1.0.0",
        "devDependencies": {
          "react": "^18.0.0",
          "react-dom": "^18.0.0",
        },
      }),
    });

    // Run the build command
    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./src/index.tsx`.cwd(dir).throws(false);

    expect(exitCode).toBe(0);

    // Check the generated HTML file for pages/index.tsx
    const htmlPage = path.join(dir, "dist", "index.html");
    expect(existsSync(htmlPage)).toBe(true);

    const htmlContent = await Bun.file(htmlPage).text();

    // Verify the static content is rendered
    expect(htmlContent).toContain("<title>LMAO</title>");
    expect(htmlContent).toContain("Hello World");
  });

  test("importing useState server-side", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-react-import", {
      "src/index.tsx": `export default { app: { framework: "react" } };`,
      "pages/index.tsx": `import { useState } from 'react';

export default function IndexPage() {
  const [count, setCount] = useState(0);

  return (
    <div>
      <title>LMAO</title>Hello World
      <button onClick={() => setCount(count + 1)}>Click me</button>
    </div>
  );
}`,
      "package.json": JSON.stringify({
        "name": "test-app",
        "version": "1.0.0",
        "devDependencies": {
          "react": "^18.0.0",
          "react-dom": "^18.0.0",
        },
      }),
    });

    // Run the build command
    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./src/index.tsx`.cwd(dir).throws(false);

    // The build should succeed - client components should support default imports
    expect(stderr.toString()).toContain(
      '"useState" is not available in a server component. If you need interactivity, consider converting part of this to a Client Component (by adding `"use client";` to the top of the file).',
    );
    expect(exitCode).toBe(1);
  });

  test("importing useState from client component", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-client-useState", {
      "src/index.tsx": `
 const bundlerOptions = {
  sourcemap: "inline",
  minify: {
    whitespace: false,
    identifiers: false,
    syntax: false,
  },
};     
export default { app: { framework: "react", bundlerOptions: { server: bundlerOptions, client: bundlerOptions, ssr: bundlerOptions } } };`,
      "pages/index.tsx": `import Counter from "../components/Counter";

export default function IndexPage() {
  return (
    <div>
      <h1>Counter Example</h1>
      <Counter />
    </div>
  );
}`,
      "components/Counter.tsx": `"use client";
import { useState } from 'react';

export default function Counter() {
  const [count, setCount] = useState(0);
  
  return (
    <div>
      <p>Count: {count}</p>
      <button onClick={() => setCount(count + 1)}>Click me</button>
    </div>
  );
}`,
      "package.json": JSON.stringify({
        "name": "test-app",
        "version": "1.0.0",
        "devDependencies": {
          "react": "^18.0.0",
          "react-dom": "^18.0.0",
        },
      }),
    });

    // Run the build command
    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./src/index.tsx`.cwd(dir).throws(false);

    // The build should succeed - client components CAN use useState
    expect(stderr.toString()).not.toContain("useState");
    expect(exitCode).toBe(0);

    // Check the generated HTML file
    const htmlPage = path.join(dir, "dist", "index.html");
    expect(existsSync(htmlPage)).toBe(true);

    const htmlContent = await Bun.file(htmlPage).text();

    // Verify the static content is rendered
    expect(htmlContent).toContain("<h1>Counter Example</h1>");

    // Verify client component script tags exist
    expect(htmlContent).toContain("<script");
    expect(htmlContent).toContain("/_bun/");

    // Extract the JS bundle filename from the HTML
    const scriptMatch = htmlContent.match(/src="[/]_bun[/]([a-z0-9]+\.js)"/);
    expect(scriptMatch).toBeTruthy();
    const bundleFilename = scriptMatch![1];

    // Check that the client bundle was created
    const clientBundle = path.join(dir, "dist", "_bun", bundleFilename);
    expect(existsSync(clientBundle)).toBe(true);

    // Also check for component-specific bundle by looking for all JS files
    const bundles = await Bun.$`ls ${path.join(dir, "dist", "_bun")}/*.js`.cwd(dir).text();
    const bundleFiles = bundles.trim().split("\n").filter(Boolean);

    // Read all bundles to find the one with our component code
    let foundCounterBundle = false;
    for (const bundleFile of bundleFiles) {
      const content = await Bun.file(bundleFile).text();
      if (content.includes("useState") && content.includes("setCount") && content.includes("Click me")) {
        foundCounterBundle = true;
        break;
      }
    }

    expect(foundCounterBundle).toBe(true);
  });

  test("inline flight data is escaped as a single unit across stream chunks", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-flight-escaping", {
      "src/index.tsx": `export default { app: { framework: "react" } };`,
      "components/Box.tsx": `"use client";

export default function Box({ children }) {
  return <b>{children}</b>;
}`,
      "pages/index.tsx": `import Box from "../components/Box";

const filler = Buffer.alloc(495, "</script>").toString();

async function Item({ index }: { index: number }) {
  return <i>{index + ":" + filler}</i>;
}

export default function IndexPage() {
  return (
    <div>
      <h1>Chunked</h1>
      <Box>hydrated</Box>
      {Array.from({ length: 120 }, (_, i) => (
        <Item key={i} index={i} />
      ))}
    </div>
  );
}`,
      "package.json": JSON.stringify({
        "name": "test-app",
        "version": "1.0.0",
        "devDependencies": {
          "react": "^18.0.0",
          "react-dom": "^18.0.0",
        },
      }),
    });

    const { exitCode } = await Bun.$`${bunExe()} build --app ./src/index.tsx --outdir ./dist`
      .cwd(dir)
      .env(bunEnv)
      .throws(false);
    expect(exitCode).toBe(0);

    const htmlContent = await Bun.file(path.join(dir, "dist", "index.html")).text();
    const opener = "(self.__bun_f||=[]).push('";
    const start = htmlContent.indexOf(opener);
    expect(start).toBeGreaterThan(-1);
    const end = htmlContent.indexOf("')</script>", start);
    expect(end).toBeGreaterThan(start);
    const payload = htmlContent.slice(start + opener.length, end);
    expect(payload).toContain("</\\script></\\script>");
    expect(payload).not.toContain("</script");
  });

  test("don't include client code if fully static route", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-no-client-js", {
      "src/index.tsx": `export default { app: { framework: "react" } };`,
      "pages/index.tsx": `
export default function IndexPage() {
  return (
    <div>
      Hello World
    </div>
  );
}`,
      "package.json": JSON.stringify({
        "name": "test-app",
        "version": "1.0.0",
        "devDependencies": {
          "react": "^18.0.0",
          "react-dom": "^18.0.0",
        },
      }),
    });

    // Run the build command
    const { exitCode, stderr } = await Bun.$`${bunExe()} build --app ./src/index.tsx`.cwd(dir).throws(false);

    // The build should succeed
    // expect(stderr.toString()).toBe("");
    expect(exitCode).toBe(0);

    // Check the generated HTML file
    const htmlPage = path.join(dir, "dist", "index.html");
    expect(existsSync(htmlPage)).toBe(true);

    const htmlContent = await Bun.file(htmlPage).text();

    // Verify the content is rendered
    expect(htmlContent).toContain("Hello World");

    // Verify NO JavaScript imports are included in the HTML
    expect(htmlContent).not.toContain('<script type="module"');
  });

  test("a page can make a WebSocket while it is prerendered", async () => {
    const dir = await tempDirWithBakeDeps("bake-production-websocket", {
      "src/index.tsx": `export default { app: { framework: "react" } };`,
      "pages/index.tsx": `export default function IndexPage() {
  const socket = new WebSocket("ws://127.0.0.1:1/");
  socket.onerror = () => {};
  const state = socket.readyState;
  socket.close();
  return <div>readyState={state}</div>;
}`,
      "package.json": JSON.stringify({
        "name": "test-app",
        "version": "1.0.0",
        "devDependencies": {
          "react": "^18.0.0",
          "react-dom": "^18.0.0",
        },
      }),
    });

    const buildProc = await Bun.$`${bunExe()} build --app ./src/index.tsx --outdir ./dist`
      .cwd(dir)
      .env(bunEnv)
      .throws(false);

    const indexHtml = await Bun.file(path.join(dir, "dist", "index.html"))
      .text()
      .catch(() => buildProc.stderr.toString());
    expect(indexHtml).toContain("readyState=<!-- -->" + WebSocket.CONNECTING);
    expect(buildProc.exitCode).toBe(0);
  });

  // A debug build with BUN_JSC_validateExceptionChecks=1 aborts on the first JSC call with an unchecked exception.
  // Windows resolves the import()'s absolute path as a relative path.
  test.skipIf(isWindows)("the module loader hooks check for exceptions", async () => {
    using dir = tempDir("bake-production-exception-checks", {
      "server.ts": `
        export async function prerender(meta) {
          return { files: { "/index.html": await meta.pageModule.default(meta.params) } };
        }
        export function getParams() {
          return [{ slug: "first" }];
        }
      `,
      "extra/banner.mjs": `export const banner = "read from disk";`,
      // The specifier is computed, so the import() is resolved at runtime and loads a file outside the bundle.
      "routes/index.ts": `
        import { join } from "node:path";
        export default async () => (await import(join(import.meta.dir, "../extra/banner.mjs"))).banner;
      `,
      "routes/posts/[slug].ts": `export default params => "post " + params.slug;`,
      "app.ts": `
        const fsr = { root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" };
        export default { app: { framework: { fileSystemRouterTypes: [fsr] } } };
      `,
      "unresolved.ts": `
        import "./does-not-exist";
        export default {};
      `,
    });
    const env = { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" };

    const built = await Bun.$`${bunExe()} build --app ./app.ts`.cwd(String(dir)).env(env).throws(false);
    const read = (file: string) =>
      Bun.file(path.join(String(dir), "dist", file))
        .text()
        .catch(() => built.stderr.toString());
    expect(await read("index.html")).toBe("read from disk");
    expect(await read("posts/first/index.html")).toBe("post first");
    expect(built.exitCode).toBe(0);

    const unresolved = await Bun.$`${bunExe()} build --app ./unresolved.ts`.cwd(String(dir)).env(env).throws(false);
    expect(unresolved.stderr.toString()).toContain("Cannot find module './does-not-exist'");
    expect(unresolved.exitCode).toBe(1);
  });
});
