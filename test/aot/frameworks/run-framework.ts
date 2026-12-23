import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isWindows, nodeExe, tempDir } from "harness";
import { cpSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { limitOfARun, limitWithASAN, moreBuildFlags } from "../harness/commands";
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

// A server answers its first request in a second or two, and makes a page again in less. One that does neither in this time never will.
const patience = isASAN ? limitWithASAN : limitOfARun;

// Next's server.js reads `parseInt(process.env.PORT, 10) || 3000`, so no server is given port 0. Two run at once, and the system may give one port twice.
const portsGiven = new Set<number>();
async function freePort(): Promise<number> {
  for (;;) {
    const server = createServer();
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    await new Promise(resolve => server.close(resolve));
    if (!portsGiven.has(port)) {
      portsGiven.add(port);
      return port;
    }
  }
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
// Whether Next made an image or took it from a cache. For a page that depends on the clock.
const headersOf = (method: string) => (method === "BYTES" ? [...keptHeaders, "x-nextjs-cache"] : keptHeaders);

/**
 * `requests`: the lines of requests/<name>.txt, each `<what> <path> [<a header or a body>] -> <status> [<words>]`. The kept headers or the text of the answer must hold the words.
 * `statuses`: the same lines as the server answered them, or with why no answer came.
 */
async function ask(base: string, requests: string[]) {
  const answers: string[] = [];
  const statuses: string[] = [];
  for (const line of requests) {
    const [, asked, status, words] = /^(.+?) -> (\d+)(?: (.+))?$/.exec(line) ?? [];
    if (!asked) throw new Error(`"${line}" gives no status`);
    const [method, written, extra] = asked.split(" ") as [string, string, string?];
    if (method === "UNTIL" && !words) throw new Error(`"${line}" gives no words to ask until`);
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
    // Next redirects a request for a payload whose path lacks `?_rsc`.
    if (method === "RSC") headers["rsc"] = "1";
    // Once it has timed out a fetch throws: a server has this long for all that one line asks of it.
    const tooLate = AbortSignal.timeout(patience);
    try {
      if (path.includes("/BUILD/")) {
        const legacy = await (await fetch(base + "/legacy", { signal: tooLate })).text();
        path = path.replace("BUILD", /"buildId":"([^"]+)"/.exec(legacy)?.[1] ?? "no-build-id");
      }
      if (method === "FORM" || method === "ACTION") {
        body = new FormData();
        headers["origin"] = base;
        body.set("word", "sent in a form");
        if (method === "FORM") body.set("file", new File(["the text of a file"], "note.txt", { type: "text/plain" }));
        else {
          const page = await (await fetch(base + path, { signal: tooLate })).text();
          for (const [, name, value] of page.matchAll(
            /<input type="hidden" name="(\$ACTION[^"]*)"(?: value="([^"]*)")?/g,
          )) {
            body.set(name!, (value ?? "").replaceAll("&quot;", '"'));
          }
        }
      }
      const sent =
        method === "RSC" || method === "BYTES" || method === "UNTIL"
          ? "GET"
          : method === "FORM" || method === "ACTION"
            ? "POST"
            : method;
      let response: Response;
      let answered: string[];
      let lacksWords: boolean;
      for (;;) {
        response = await fetch(base + path, { method: sent, headers, body, redirect: "manual", signal: tooLate });
        const text =
          method === "BYTES"
            ? await response.bytes().then(bytes => `${bytes.length} bytes, ${Bun.hash(bytes).toString(16)}`)
            : await response.text();
        const kept = headersOf(method).map(
          name => `${name}=${(response.headers.get(name) ?? "-").replaceAll(base, "<base>")}`,
        );
        const shown =
          method === "RSC"
            ? text
                .split("\n")
                .filter(each => /person|doubled|post |letters/.test(each))
                .join(" ")
                .replace(/"b":"[^"]*"/, '"b":"<build>"')
            : visible(text).replaceAll(base, "<base>");
        answered = [`${asked} -> ${response.status} ${kept.join(" ")}`, shown];
        // In the headers and the text alone: the request has its own words in its path.
        lacksWords = words !== undefined && !`${kept.join(" ")}\n${shown}`.includes(words);
        // No event says when Next has made a page again. Only its words show it, so UNTIL asks until they are there. Another status will not become them.
        if (method !== "UNTIL" || !lacksWords || response.status !== Number(status)) break;
        await Bun.sleep(5);
      }
      if (method === "ACTION") {
        const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0]!;
        answered.push(visible(await (await fetch(base + path, { headers: { cookie }, signal: tooLate })).text()));
      }
      statuses.push(
        `${asked} -> ${response.status}${words === undefined ? "" : lacksWords ? ` without "${words}"` : ` ${words}`}`,
      );
      answers.push(...answered);
    } catch (error) {
      const unanswered = `${asked} -> ${(error as Error).message.replaceAll(base, "<base>")}`;
      statuses.push(unanswered);
      answers.push(unanswered);
    }
  }
  return { answers, statuses };
}

/** The errors that a server named on stderr. Around them plain Bun quotes the source and an executable does not, and the frames below name other paths. */
const errorsNamed = (stderr: string) =>
  stderr
    .split("\n")
    .map(line => line.replace(/^[\s⨯]+/, ""))
    .filter(line => /^(error|[A-Za-z]*Error)\b/.test(line));

async function serve(cwd: string, cmd: string[], requests: string[], more: Record<string, string> = {}) {
  const port = await freePort();
  await using server = Bun.spawn({
    cmd,
    cwd,
    env: { ...env, ...more, PORT: String(port), NITRO_PORT: String(port) },
    stdout: "pipe",
    stderr: "pipe",
  });
  // Read from the start: a server that cannot write to a full pipe stops.
  const printed = Promise.all([server.stdout.text(), server.stderr.text()]);
  const base = `http://127.0.0.1:${port}`;
  const tooLate = AbortSignal.timeout(patience);
  for (;;) {
    try {
      await (await fetch(base + "/", { redirect: "manual", signal: tooLate })).arrayBuffer();
      break;
    } catch {
      const ended = server.signalCode ?? server.exitCode;
      if (ended !== null) throw new Error(`the server ended with ${ended}: ${(await printed).join("")}`);
      if (tooLate.aborted) {
        server.kill("SIGKILL");
        throw new Error(`the server answered nothing in ${patience / 1000} s: ${(await printed).join("")}`);
      }
      await Bun.sleep(5);
    }
  }
  const asked = await ask(base, requests);
  server.kill();
  const [[, stderr]] = await Promise.all([printed, server.exited]);
  return {
    ...asked,
    ended: { exitCode: server.exitCode, signal: server.signalCode },
    errors: errorsNamed(stderr),
    stderr,
  };
}

/** Both to their end, also where one fails: a server that is left running holds its folder and its port. */
async function both<One, Other>(one: Promise<One>, other: Promise<Other>): Promise<[One, Other]> {
  await Promise.allSettled([one, other]);
  return [await one, await other];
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
      const requests = readFileSync(join(import.meta.dir, "requests", `${name}.txt`), "utf8")
        .split(/\r?\n/)
        .filter(Boolean);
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

      // No server has run in the folder yet. One that has leaves its caches there: they would be embedded, and the executable would answer from them.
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

      const movedAway = join(String(dir), "moved-away");
      renameSync(site, movedAway);
      const sources = framework.isCopiedToServerByItself
        ? join(String(dir), "copy-moved-away")
        : join(movedAway, framework.directory);
      if (framework.isCopiedToServerByItself) renameSync(directory, sources);
      // Next's server.js calls process.chdir(__dirname).
      mkdirSync(directory, { recursive: true });

      const [plain, compiled] = await both(
        serve(sources, [bunExe(), framework.entryPoint], requests),
        serve(
          directory,
          [executable],
          requests,
          framework.evaluatesText ? {} : { BUN_JSC_crashIfInterpreterIsUsed: "1" },
        ),
      );
      const compared = (server: typeof plain) => ({
        answers: server.answers,
        ended: server.ended,
        errors: server.errors,
      });
      // A server answers 500 and says why on stderr alone.
      if (!Bun.deepEquals(plain.statuses, requests) || !Bun.deepEquals(compared(compiled), compared(plain)))
        console.error(`the stderr of plain Bun:\n${plain.stderr}\nthe stderr of the executable:\n${compiled.stderr}`);
      // The executable is held to what plain Bun answers, and plain Bun to the statuses in requests/: a request goes on asking what it was written to ask.
      expect(plain.statuses).toEqual(requests);
      expect(compared(compiled)).toEqual(compared(plain));
    },
    1_200_000,
  );
}
