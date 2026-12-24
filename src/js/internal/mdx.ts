// Loaded when the CLI receives an MDX entry point.

import type { HTMLBundle } from "bun";
const initial = performance.now();
const argv = process.argv;

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const {
  defaultServeFlags,
  parseServeFlag,
  serveOnFreePort,
  printBannerAndHandleShortcuts,
} = require("internal/serve_cli");

const env = Bun.env;

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

function emitMdxWrapperScript(mdxAbsolutePath: string) {
  // Use string concatenation to avoid the build preprocessor's import-extraction regex
  // from matching import statements inside this template literal.
  const imp = "import";
  return [
    imp + ' React from "react";',
    imp + ' { createRoot } from "react-dom/client";',
    imp + " MDXContent from " + JSON.stringify(mdxAbsolutePath) + ";",
    "",
    'const rootEl = document.getElementById("root");',
    "if (!rootEl) {",
    '  throw new Error("Missing #root mount element for MDX page");',
    "}",
    "",
    "const root = createRoot(rootEl);",
    "root.render(React.createElement(MDXContent, {}));",
  ].join("\n");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function emitMdxHtmlShell(wrapperScriptName: string, title: string) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    <style>
      html, body {
        margin: 0;
        padding: 0;
      }
      body {
        font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji";
        line-height: 1.5;
        padding: 2rem;
      }
      img {
        max-width: 100%;
      }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./${wrapperScriptName}"></script>
  </body>
</html>
`;
}

async function start() {
  let args: string[] = [];
  const cwd = process.cwd();
  const flags = defaultServeFlags();

  for (let i = 1, argvLength = argv.length; i < argvLength; i++) {
    const arg = argv[i];
    const isFileLikeArg =
      arg.includes("*") || arg.includes("**") || arg.includes("{") || arg.includes("/") || arg.includes("\\");

    if (!arg.endsWith(".mdx") && !isFileLikeArg) {
      const used = parseServeFlag(argv, i, flags);
      if (used > 1) i += used - 1;

      if (arg === "--help") {
        console.log(`
Bun v${Bun.version} (mdx)

Usage:
  bun [...mdx-files] [options]

Options:

  --port <NUM>
  --host <STR>, --hostname <STR>
  --console # print console logs from browser
  --no-console # don't print console logs from browser
Examples:

  bun index.mdx
  bun ./index.mdx ./docs/getting-started.mdx --port=3000
  bun index.mdx --host=localhost:3000
  bun index.mdx --hostname=localhost:3000
  bun ./*.mdx
  bun index.mdx --console
`);
        process.exit(0);
      }
    }
  }

  for (let i = 1, argvLength = argv.length; i < argvLength; i++) {
    const arg = argv[i];
    const isGlobArg = arg.includes("*") || arg.includes("**") || arg.includes("{");

    if (arg.endsWith(".mdx") || isGlobArg) {
      if (isGlobArg) {
        const glob = new Bun.Glob(arg);

        for (const file of glob.scanSync(cwd)) {
          let resolved = path.resolve(cwd, file);
          if (resolved.includes(path.sep + "node_modules" + path.sep)) {
            continue;
          }

          try {
            resolved = Bun.resolveSync(resolved, cwd);
          } catch {
            resolved = Bun.resolveSync("./" + resolved, cwd);
          }

          if (resolved.includes(path.sep + "node_modules" + path.sep)) {
            continue;
          }

          args.push(resolved);
        }
      } else {
        let resolved = arg;
        try {
          resolved = Bun.resolveSync(arg, cwd);
        } catch {
          resolved = Bun.resolveSync("./" + arg, cwd);
        }

        if (resolved.includes(path.sep + "node_modules" + path.sep)) {
          continue;
        }

        args.push(resolved);
      }
    }
  }

  if (args.length > 1) {
    args = [...new Set(args)];
  }

  if (args.length === 0) {
    throw new Error("No MDX files found matching " + JSON.stringify(Bun.main));
  }

  args.sort((a, b) => a.localeCompare(b));

  let commonDirectory = path.dirname(args[0]);
  for (const arg of args.slice(1)) {
    while (true) {
      const relative = path.relative(commonDirectory, arg);
      if (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) break;
      const parent = path.dirname(commonDirectory);
      if (parent === commonDirectory) throw new Error("MDX entries must share a filesystem root");
      commonDirectory = parent;
    }
  }

  const servePaths = args.map(arg => {
    const isIndexMdx = path.basename(arg) === "index.mdx";
    let servePath = path.relative(commonDirectory, arg);
    if (process.platform === "win32") servePath = servePath.replaceAll("\\", "/");

    if (isIndexMdx && servePath.length === 0) {
      servePath = "/";
    } else if (isIndexMdx) {
      servePath = servePath.slice(0, -"index.mdx".length);
    }

    if (servePath.endsWith(".mdx")) {
      servePath = servePath.slice(0, -".mdx".length);
    }

    if (servePath.endsWith("/")) {
      servePath = servePath.slice(0, -1);
    }

    if (servePath.startsWith("/")) {
      servePath = servePath.slice(1);
    }

    if (servePath === "/") servePath = "";

    return servePath;
  });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bun-mdx-"));
  process.on("exit", () => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  });

  const htmlEntryPaths = args.map((mdxPath, index) => {
    const entryDir = path.join(tmpRoot, String(index));
    ensureDir(entryDir);

    const wrapperScriptName = "entry.js";
    const wrapperScriptPath = path.join(entryDir, wrapperScriptName);
    const htmlPath = path.join(entryDir, "index.html");

    let moduleDirectory = path.dirname(mdxPath);
    while (true) {
      const nodeModules = path.join(moduleDirectory, "node_modules");
      if (fs.existsSync(nodeModules)) {
        fs.symlinkSync(nodeModules, path.join(entryDir, "node_modules"), "junction");
        break;
      }
      const parent = path.dirname(moduleDirectory);
      if (parent === moduleDirectory) break;
      moduleDirectory = parent;
    }

    fs.writeFileSync(wrapperScriptPath, emitMdxWrapperScript(mdxPath), "utf8");
    const titleBase = path.basename(mdxPath, ".mdx");
    fs.writeFileSync(htmlPath, emitMdxHtmlShell(wrapperScriptName, titleBase), "utf8");
    return htmlPath;
  });

  const htmlImports = await Promise.all(
    htmlEntryPaths.map(arg => {
      return import(arg).then(m => m.default as HTMLBundle);
    }),
  );

  if (htmlImports.length === 1) {
    servePaths[0] = "*";
  }

  const staticRoutes = htmlImports.reduce(
    (acc, htmlImport, index) => {
      const servePath = servePaths[index];
      acc["/" + servePath] = htmlImport;
      return acc;
    },
    {} as Record<string, HTMLBundle>,
  );

  const server = serveOnFreePort(
    "bun mdx",
    port => ({
      routes: staticRoutes,
      development:
        env.NODE_ENV !== "production"
          ? {
              console: flags.console,
              hmr: undefined,
            }
          : false,
      hostname: flags.hostname ?? "localhost",
      port,
      fetch() {
        return new Response("Not found", { status: 404 });
      },
    }),
    flags.port,
  );
  const elapsed = (performance.now() - initial).toFixed(2);

  let pathnameToPrint;
  if (servePaths.length === 1) {
    pathnameToPrint = servePaths[0];
  } else {
    const indexRoute = servePaths.find(a => a === "index" || a === "" || a === "/");
    pathnameToPrint = indexRoute !== undefined ? indexRoute : servePaths[0];
  }
  pathnameToPrint ||= "/";
  if (pathnameToPrint === "*") {
    pathnameToPrint = "/";
  }

  const routes =
    htmlImports.length > 1 || (servePaths[0] !== "" && servePaths[0] !== "*")
      ? servePaths.map((route, i) => ({ route, file: args[i] }))
      : [];

  printBannerAndHandleShortcuts({ server, elapsed, pathname: pathnameToPrint, routes });
}

export default { start };
