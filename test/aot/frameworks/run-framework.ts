import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isWindows, nodeExe, tempDir } from "harness";
import { cpSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { moreBuildFlags } from "../harness/commands";
import { run as runCommand } from "../harness/run";
import { test } from "../supported";

interface Framework {
  build: string[];
  // `ng build` registers a module loader hook, which Bun does not have.
  isBuiltByNode?: boolean;
  binaryFiles?: Record<string, string>;
  copiedAfterTheBuild?: [from: string, to: string][];
  directory: string;
  /** The framework makes the folder to be copied to a server by itself, so it is served and built where no folder above it has packages. */
  isCopiedToServerByItself?: boolean;
  entryPoint: string;
  moreEntryPoints?: string[];
  assets: string[];
  evaluatesText?: boolean;
  /** A Bun with ASAN takes over ten minutes. */
  isLeftOutWithASAN?: boolean;
}

const frameworks = {
  "next": {
    build: ["node_modules/next/dist/bin/next", "build"],
    isBuiltByNode: isASAN,
    binaryFiles: {
      "public/picture.png":
        "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAABEUlEQVR42u3PAUYlAABAwU9RFEVRFEVRFEVRFMXGRlEURVEURVEURdGjaClaiqIoiqIoiqIoiqIoiqIoiqIoiqKoI3SBNzeYQOCb4E9C3wl/JfKZ6Edi74m/JfGa5EtSz0k/JfOY7ENy98nfpXCbok2K1yldpXyZykWq56mdpX6axkmax2kdpX2EziG6B+nthz4GevjXxXAH/9sYa2GiiakGZuqYq2GhiqUKVspYK2HjL1t/2ClgL4+DHI6yOMngLI2LFK6SuEngLo6HGJ6ieIngLYyPEL6CCBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQMGfgv8AOiR8VoP+egrAAAAAElFTkSuQmCC",
    },
    copiedAfterTheBuild: [
      ["public", ".next/standalone/public"],
      [".next/static", ".next/standalone/.next/static"],
    ],
    directory: ".next/standalone",
    isCopiedToServerByItself: true,
    entryPoint: "./server.js",
    moreEntryPoints: [".next/server/**/*.js"],
    assets: [".next", "public", "node_modules/@img"],
    evaluatesText: true,
  },
  "nuxt": {
    build: ["node_modules/nuxt/bin/nuxt.mjs", "build"],
    directory: ".",
    entryPoint: "./.output/server/index.mjs",
    assets: [".output/public"],
    isLeftOutWithASAN: true,
  },
  "sveltekit": {
    build: ["node_modules/vite/bin/vite.js", "build"],
    directory: ".",
    entryPoint: "./build/index.js",
    assets: ["build/client", "build/prerendered"],
  },
  "angular": {
    build: ["node_modules/@angular/cli/bin/ng.js", "build"],
    isBuiltByNode: true,
    directory: ".",
    entryPoint: "./dist/site/server/server.mjs",
    moreEntryPoints: ["dist/site/server/{angular,chunk,main,polyfills}*.mjs", "dist/site/server/assets-chunks/*.mjs"],
    assets: ["dist/site/browser", "dist/site/server"],
    isLeftOutWithASAN: true,
  },
} satisfies Record<string, Framework>;

const env = {
  ...bunEnv,
  NODE_ENV: "production",
  HOST: "127.0.0.1",
  HOSTNAME: "127.0.0.1",
  NEXT_TELEMETRY_DISABLED: "1",
  NUXT_TELEMETRY_DISABLED: "1",
  NG_CLI_ANALYTICS: "false",
};

// The frameworks' own build tools have pools of native threads, a thread for each processor, and end a whole pool at once.
// glibc keeps the stacks of ended threads mapped up to this many bytes; its default has room for twenty of them.
const buildToolEnv = { ...env, GLIBC_TUNABLES: "glibc.pthread.stack_cache_size=1073741824" };

async function run(cwd: string, cmd: string[], variables: typeof env = env) {
  const { stdout, stderr, exitCode } = await runCommand(cmd, cwd, variables);
  return { output: exitCode === 0 ? "" : stdout + stderr, exitCode };
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise(resolve => server.close(resolve));
  return port;
}

const visible = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<link[^>]*>/g, "")
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<template[^>]*><\/template>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s+/g, " ")
    .trim();

const keptHeaders = [
  "content-type",
  "location",
  "x-middleware-ran",
  "x-made-by",
  "cache-control",
  "set-cookie",
  "content-range",
  "allow",
];

async function ask(base: string, requests: string): Promise<string[]> {
  const answers: string[] = [];
  for (const line of requests.split("\n").filter(Boolean)) {
    const [method, written, extra] = line.split(" ") as [string, string, string?];
    if (method === "WAIT") {
      await Bun.sleep(Number(written));
      continue;
    }
    const headers: Record<string, string> = {};
    let body: string | FormData | undefined;
    let path = written;
    if (method === "POST") {
      body = extra;
      headers["content-type"] = "application/json";
    } else if (extra) {
      const colon = extra.indexOf(":");
      headers[extra.slice(0, colon)] = decodeURIComponent(extra.slice(colon + 1));
    }
    if (method === "RSC") headers["rsc"] = "1";
    try {
      if (path.includes("/BUILD/")) {
        path = path.replace(
          "BUILD",
          /"buildId":"([^"]+)"/.exec(await (await fetch(base + "/legacy")).text())?.[1] ?? "no-build-id",
        );
      }
      if (method === "FORM" || method === "ACTION") {
        body = new FormData();
        headers["origin"] = base;
        body.set("word", "sent in a form");
        if (method === "FORM") body.set("file", new File(["the text of a file"], "note.txt", { type: "text/plain" }));
        else {
          const page = await (await fetch(base + path)).text();
          for (const [, name, value] of page.matchAll(
            /<input type="hidden" name="(\$ACTION[^"]*)"(?: value="([^"]*)")?/g,
          )) {
            body.set(name!, (value ?? "").replaceAll("&quot;", '"'));
          }
        }
      }
      const sent =
        method === "RSC" || method === "BYTES" ? "GET" : method === "FORM" || method === "ACTION" ? "POST" : method;
      const response = await fetch(base + path, { method: sent, headers, body, redirect: "manual" });
      const text =
        method === "BYTES"
          ? await response.bytes().then(bytes => `${bytes.length} bytes, ${Bun.hash(bytes).toString(16)}`)
          : await response.text();
      answers.push(
        `${method} ${written} -> ${response.status} ${keptHeaders.map(name => `${name}=${(response.headers.get(name) ?? "-").replaceAll(base, "<base>")}`).join(" ")}`,
      );
      answers.push(
        method === "RSC"
          ? text
              .split("\n")
              .filter(each => /person|doubled|post |letters/.test(each))
              .join(" ")
              .replace(/"b":"[^"]*"/, '"b":"<build>"')
          : visible(text).replaceAll(base, "<base>"),
      );
      if (method === "ACTION") {
        const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0]!;
        answers.push(visible(await (await fetch(base + path, { headers: { cookie } })).text()));
      }
    } catch (error) {
      answers.push(`${method} ${written} -> ${(error as Error).message.replaceAll(base, "<base>")}`);
    }
  }
  return answers;
}

async function serve(cwd: string, cmd: string[], requests: string, more: Record<string, string> = {}) {
  const port = await freePort();
  await using server = Bun.spawn({
    cmd,
    cwd,
    env: { ...env, ...more, PORT: String(port), NITRO_PORT: String(port) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const base = `http://127.0.0.1:${port}`;
  for (;;) {
    try {
      await (await fetch(base + "/", { redirect: "manual" })).arrayBuffer();
      break;
    } catch {
      const ended = server.signalCode ?? server.exitCode;
      if (ended !== null)
        throw new Error(`the server ended with ${ended}: ${await server.stdout.text()}${await server.stderr.text()}`);
      await Bun.sleep(5);
    }
  }
  const answers = await ask(base, requests);
  server.kill();
  await server.exited;
  return { answers, stderr: await server.stderr.text() };
}

export function testFramework(name: keyof typeof frameworks, form: "in place" | "one file" = "in place") {
  const framework: Framework = frameworks[name];
  // TODO: on Windows x64 the build of next ends with exit code 9 and says nothing. A build that dies is no goal, so the case runs there all the same: it says how each
  // step ended and all that the step said, and it turns red on the day on which the build ends well.
  const diesToday = name === "next" && isWindows && process.arch === "x64";
  const title = form === "in place" ? name : `${name}, as one file`;
  const ended = async (step: string, running: ReturnType<typeof run>) => {
    const result = await running;
    if (diesToday) console.error(`STEP ${step}: exit code ${result.exitCode}${result.output && ":\n" + result.output}`);
    return result;
  };
  (diesToday
    ? test.failing
    : test.skipIf(
        (framework.isBuiltByNode === true && !nodeExe()) || (framework.isLeftOutWithASAN === true && isASAN),
      ))(
    diesToday ? `${title}: on Windows x64 the build ends with exit code 9 and says nothing` : title,
    async () => {
      using dir = tempDir(`aot-framework-${name}`, {});
      const site = join(String(dir), "site");
      cpSync(join(import.meta.dir, "apps", name), site, { recursive: true });
      const requests = readFileSync(join(import.meta.dir, "requests", `${name}.txt`), "utf8");
      for (const [path, base64] of Object.entries(framework.binaryFiles ?? {}))
        writeFileSync(join(site, path), Buffer.from(base64, "base64"));

      const installed = process.env.BUN_TEST_AOT_FRAMEWORK_PACKAGES;
      expect(
        await ended(
          "the packages",
          installed
            ? run(site, ["cp", "-R", join(installed, name, "node_modules"), "node_modules"])
            : run(site, [bunExe(), "install", "--frozen-lockfile", "--ignore-scripts", "--linker", "hoisted"]),
        ),
      ).toEqual({ output: "", exitCode: 0 });

      mkdirSync(join(site, "node_modules", "@types"), { recursive: true });
      symlinkSync(
        join(import.meta.dir, "..", "..", "..", "packages", "bun-types"),
        join(site, "node_modules", "@types", "bun"),
      );

      if (name === "sveltekit")
        expect(
          await run(site, [bunExe(), "--bun", "node_modules/@sveltejs/kit/svelte-kit.js", "sync"], buildToolEnv),
        ).toEqual({ output: "", exitCode: 0 });
      expect(
        await ended(
          "the framework's own build",
          run(
            site,
            [...(framework.isBuiltByNode ? [nodeExe()!] : [bunExe(), "--bun"]), ...framework.build],
            buildToolEnv,
          ),
        ),
      ).toEqual({ output: "", exitCode: 0 });
      for (const [from, to] of framework.copiedAfterTheBuild ?? [])
        cpSync(join(site, from), join(site, to), { recursive: true });

      const directory = framework.isCopiedToServerByItself
        ? join(String(dir), "copied")
        : join(site, framework.directory);
      if (framework.isCopiedToServerByItself) renameSync(join(site, framework.directory), directory);
      const { answers: expected } = await serve(directory, [bunExe(), framework.entryPoint], requests);
      expect(expected.join("\n")).not.toContain("Unable to connect");

      const executable = join(String(dir), "executable");
      const build = [
        bunExe(),
        "build",
        "--compile",
        "--aot",
        ...moreBuildFlags,
        ...(form === "in place" ? ["--compile-in-place"] : []),
        framework.entryPoint,
        ...(framework.moreEntryPoints ?? []),
        ...framework.assets.flatMap(asset => ["--asset", asset]),
        "--outfile",
        executable,
      ];
      const built = await ended("bun build --compile --aot", run(directory, build));
      if (diesToday && built.exitCode !== 0)
        await ended("the same on one thread", run(directory, [...build, "--aot-threads=1"]));
      expect(built).toEqual({ output: "", exitCode: 0 });

      renameSync(site, join(String(dir), "moved-away"));
      if (framework.isCopiedToServerByItself) renameSync(directory, join(String(dir), "copy-moved-away"));
      // Next's server.js calls process.chdir(__dirname).
      mkdirSync(directory, { recursive: true });

      const { answers, stderr } = await serve(
        directory,
        [executable],
        requests,
        framework.evaluatesText ? {} : { BUN_JSC_crashIfInterpreterIsUsed: "1" },
      );
      // A server answers 500 and says why on stderr alone.
      if (!Bun.deepEquals(answers, expected)) console.error(`the server's stderr:\n${stderr}`);
      expect(answers).toEqual(expected);
    },
    1_200_000,
  );
}
