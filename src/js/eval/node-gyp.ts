// What `bun x node-gyp` runs with BUN_FEATURE_FLAG_EXPERIMENTAL_NODE_GYP: the `configure`, `build`, `clean` and
// `rebuild` of https://github.com/nodejs/node-gyp/tree/v13.1.0/lib, without Python and make.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { execute } from "./node-gyp/execute.ts";
import { ensureHeaders, expandHome, releaseOf, type Runtime } from "./node-gyp/headers.ts";
import { load, splitShellWords, type Input, type Loaded } from "./node-gyp/input.ts";
import { generate, generatorVariables, toolchainFromEnvironment } from "./node-gyp/make.ts";
import { knownOptions, parseArguments, type Options } from "./node-gyp/options.ts";
import { GypError, Unsupported, type Variables } from "./node-gyp/python.ts";

/** What `configure` leaves for `build` in place of a Makefile. */
type Plan = Loaded & { input: Input; toolchain: Record<string, string> };
const planPath = "build/bun-gyp.json";
const configPath = "build/config.gypi";

/** The part of https://github.com/nodejs/node-gyp/blob/v13.1.0/addon.gypi that applies to Linux. */
const addonGypi = {
  variables: {
    "node_engine_include_dir%": "deps/v8/include",
    "node_host_binary%": "node",
    "node_with_ltcg%": "true",
  },
  target_defaults: {
    type: "loadable_module",
    win_delay_load_hook: "true",
    product_prefix: "",
    include_dirs: [
      "<(node_root_dir)/include/node",
      "<(node_root_dir)/src",
      "<(node_root_dir)/deps/openssl/config",
      "<(node_root_dir)/deps/openssl/openssl/include",
      "<(node_root_dir)/deps/uv/include",
      "<(node_root_dir)/deps/zlib",
      "<(node_root_dir)/<(node_engine_include_dir)",
    ],
    "defines!": ["BUILDING_UV_SHARED=1", "BUILDING_V8_SHARED=1"],
    defines: [
      "NODE_GYP_MODULE_NAME=>(_target_name)",
      "USING_UV_SHARED=1",
      "USING_V8_SHARED=1",
      "V8_DEPRECATION_WARNINGS=1",
    ],
    target_conditions: [
      ['_type=="loadable_module"', { product_extension: "node", defines: ["BUILDING_NODE_EXTENSION"] }],
    ],
    conditions: [
      ['OS!="win"', { defines: ["_LARGEFILE_SOURCE", "_FILE_OFFSET_BITS=64"] }],
      ['target_arch!="ia32"', { cflags: ["-fPIC"] }],
    ],
  },
};
const addonGypiPath = "bun:addon.gypi";

/** The node-gyp package runs in the first `node` on PATH, and builds for it. */
function findRuntime(): Runtime {
  const node = Bun.which("node");
  if (node === null || realpathSync(node) === process.execPath) return process as unknown as Runtime;
  const { exitCode, stdout } = Bun.spawnSync(
    [
      node,
      "-p",
      "const { version, arch, release, config } = process; JSON.stringify({ version, arch, release, config })",
    ],
    { stderr: "inherit" },
  );
  if (exitCode !== 0) throw new GypError(`${node} exited with code ${exitCode}`);
  return JSON.parse(stdout.toString().trimEnd().split("\n").at(-1)!);
}

function refuseOtherToolchains(options: Options) {
  const { env } = process;
  for (const name of ["GYP_CROSSCOMPILE", "GYP_GENERATOR_FLAGS", "MAKE"]) {
    if (env[name]) throw new Unsupported("$" + name);
  }
  for (const tool of ["AR", "CC", "CXX"]) {
    if (env[tool + "_host"] || env[tool + "_target"]) throw new Unsupported("cross-compiling");
  }
  if (options.make) throw new Unsupported("--make");
  if (/(^|\s)[\w.]+=/.test(env.MAKEFLAGS ?? "")) throw new Unsupported("the variables in $MAKEFLAGS");
}

function refuseWebAssembly() {
  const { CC, CFLAGS = "", CXX, CXXFLAGS = "" } = process.env;
  if (!CC && !CXX) return;
  const compiler = splitShellWords(CC ? `${CC} ${CFLAGS}` : `${CXX} ${CXXFLAGS}`);
  if (Bun.which(compiler[0]) === null) throw new GypError(`The compiler ${compiler[0]} was not found`);
  const { stdout } = Bun.spawnSync([...compiler, "-dM", "-E", "-x", "c", "/dev/null"], { stderr: "inherit" });
  if (/^#define (__EMSCRIPTEN__|__wasm__) /m.test(stdout.toString())) throw new Unsupported("WebAssembly");
}

/** A Node.js from a distribution can have its headers next to it. */
function installedHeaders({ config: { variables } }: Runtime, version: string) {
  if (!variables.use_prefix_to_find_headers) return;
  const header = join(variables.node_prefix as string, "include/node/node_version.h");
  if (!existsSync(header)) return;
  const text = readFileSync(header, "utf8");
  const parts = ["MAJOR", "MINOR", "PATCH"].map(
    it => new RegExp(`^#define NODE_${it}_VERSION (\\d+)`, "m").exec(text)?.[1],
  );
  if (parts.join(".") === version) return variables.node_prefix as string;
}

/** Only for the packages that run it themselves, so there does not have to be one. */
function findPython(options: Options) {
  const { NODE_GYP_FORCE_PYTHON: forced, PYTHON } = process.env;
  for (const candidate of forced ? [forced] : [options.python, PYTHON, "python3", "python"]) {
    const path = candidate && Bun.which(candidate);
    if (!path) continue;
    const code = "import sys; sys.stdout.write(sys.executable if sys.version_info >= (3, 6) else '')";
    const executable = Bun.spawnSync([path, "-c", code], { stderr: "ignore" }).stdout.toString().trim();
    if (executable) return executable;
  }
  return "python";
}

function baseConfig(options: Options, runtime: Runtime, nodeDir: string): Runtime["config"] {
  const usesOtherHeaders = options.nodedir || options.disturl || options["dist-url"];
  if (!usesOtherHeaders || options["force-process-config"]) return runtime.config;
  try {
    const text = readFileSync(resolve(nodeDir, "include/node/config.gypi"), "utf8");
    return JSON.parse(
      text
        .replace(/#.*/g, "")
        .replace(/'$\s+'/gm, "")
        .replace(/'/g, '"'),
    );
  } catch (error) {
    console.error(`warn: using process.config: ${(error as Error).message}`);
    return runtime.config;
  }
}

function writeConfigGypi(options: Options, runtime: Runtime, nodeDir: string, python: string) {
  const base = baseConfig(options, runtime, nodeDir);
  const target_arch = options.arch || runtime.arch;
  const config = {
    ...base,
    target_defaults: {
      ...base.target_defaults,
      cflags: [],
      defines: [],
      include_dirs: [],
      libraries: [],
      default_configuration: buildTypeOf(options, base),
    },
    variables: {
      ...base.variables,
      target_arch,
      nodedir: nodeDir,
      python,
      standalone_static_library: options.thin ? 0 : 1,
      ...Object.fromEntries(
        Object.entries(options)
          .filter(([name]) => !knownOptions.includes(name) && name !== "argv")
          .map(([name, value]) => [name.replaceAll("-", "_"), value]),
      ),
    },
  };
  const json = JSON.stringify(config, (_, value) => (typeof value === "boolean" ? String(value) : value), 2);
  writeFileSync(configPath, `# Do not edit. File was generated by node-gyp's "configure" step\n${json}\n`);
}

function buildTypeOf(options: Options, config: Runtime["config"]) {
  if ("debug" in options) return options.debug ? "Debug" : "Release";
  return (config.target_defaults?.default_configuration as string) || "Release";
}

/** What follows `--` on the command line of `configure`. */
function parseGypArguments(args: string[]) {
  const defines = splitShellWords(process.env.GYP_DEFINES ?? "");
  const includes: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const [, flag, attached] = /^(-[DIf]|--include(?==|$)|--format(?==|$))=?([^]*)$/.exec(args[i]) ?? [];
    const value = attached || args[++i];
    if (flag === "-D") defines.push(value);
    else if (flag === "-I" || flag === "--include") includes.push(value);
    else if (flag === undefined || value !== "make") throw new Unsupported(`the arguments ${args.join(" ")}`);
  }
  const variables: Variables = {};
  for (const define of defines) {
    const [, name, value] = /^([^=]*)(?:=([^]*))?$/.exec(define)!;
    variables[name] = value === undefined ? true : /^\s*[-+]?\d{1,15}\s*$/.test(value) ? Number(value) : value;
  }
  return { variables, includes };
}

function writePlan(input: Input, toolchain: Plan["toolchain"]): Plan {
  const plan = { input, toolchain, ...load(input, { [addonGypiPath]: addonGypi }) };
  // Finds what is not supported while the node-gyp package can still do the configuring.
  for (const buildType of ["Debug", "Release"]) generate(plan.targets, buildType, toolchain);
  writeFileSync(planPath, JSON.stringify(plan));
  return plan;
}

async function configure(options: Options, args: string[]) {
  rmSync(planPath, { force: true });
  refuseOtherToolchains(options);
  refuseWebAssembly();
  const gyp = parseGypArguments(args);
  if ("OS" in gyp.variables || "OS" in options) throw new Unsupported("setting the variable OS");
  const runtime = findRuntime();
  const release = releaseOf(options, runtime);
  options.nodedir ||= installedHeaders(runtime, release.version);
  const nodeDir = options.nodedir ? expandHome(options.nodedir) : await ensureHeaders(options, release);

  const { env } = process;
  env.PYTHON = findPython(options);
  mkdirSync("build", { recursive: true });
  writeConfigGypi(options, runtime, nodeDir, env.PYTHON);

  const commonGypi = resolve(nodeDir, "include/node/common.gypi");
  writePlan(
    {
      variables: {
        ...generatorVariables,
        ...gyp.variables,
        library: "shared_library",
        visibility: "default",
        node_root_dir: nodeDir,
        node_lib_file: join(nodeDir, options.nodedir ? "$(Configuration)" : "<(target_arch)", release.name + ".lib"),
        module_root_dir: process.cwd(),
        node_engine: "v8",
      },
      includes: [
        ...[join(env.GYP_CONFIG_DIR ? expandHome(env.GYP_CONFIG_DIR) : join(homedir(), ".gyp"), "include.gypi")].filter(
          existsSync,
        ),
        ...gyp.includes,
        resolve(configPath),
        ...[resolve("config.gypi"), resolve("common.gypi")].filter(existsSync),
        addonGypiPath,
        existsSync(commonGypi) ? commonGypi : resolve(nodeDir, "common.gypi"),
      ],
    },
    toolchainFromEnvironment(),
  );
  rmSync("build/Makefile", { force: true });
}

function jobsOf(options: Options) {
  const { JOBS, MAKEFLAGS = "" } = process.env;
  const jobs = options.jobs || JOBS || "";
  if (parseInt(jobs) > 0) return parseInt(jobs);
  if (jobs.toUpperCase() === "MAX") return availableParallelism();
  const [flag, count] = /(?<!\S)(?:-j\s*|--jobs\b=?)(\d*)/.exec(MAKEFLAGS) ?? [];
  return flag === undefined ? 1 : Number(count) || availableParallelism();
}

/** What follows `build` on the command line. */
function parseMakeArguments(args: string[], options: Options) {
  if (["verbose", "silly"].includes(options.loglevel!)) process.env.V = "1";
  return args.filter(arg => {
    const [, name, value] = /^(V|AR|CC|CXX|LINK|(?:C|CPP|CXX|LD)FLAGS)=([^]*)$/.exec(arg) ?? [];
    // The Makefile does not assign these, so it makes no difference that they are not from the environment.
    if (name !== undefined) process.env[name] = value;
    else if (arg.startsWith("-") || arg.includes("=")) throw new Unsupported(`the argument ${arg}`);
    return name === undefined;
  });
}

async function build(options: Options, args: string[]) {
  if (!existsSync(configPath)) throw new GypError("You must run `node-gyp configure` first!");
  if (!existsSync(planPath) || existsSync("build/Makefile")) {
    throw new Unsupported("a build directory that the node-gyp package configured");
  }
  refuseOtherToolchains(options);
  const goals = parseMakeArguments(args, options);

  let plan: Plan = JSON.parse(readFileSync(planPath, "utf8"));
  const planned = statSync(planPath).mtimeMs;
  if (plan.files.some(file => (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > planned)) {
    plan = writePlan(plan.input, plan.toolchain);
  }

  const config: Runtime["config"] = JSON.parse(readFileSync(configPath, "utf8").replace(/#.+\n/, ""));
  const buildType = buildTypeOf(options, config);
  const graph = generate(plan.targets, buildType, plan.toolchain);
  hasStartedCompiling = true;

  const python = config.variables.python as string;
  const bins = resolve("build/node_gyp_bins");
  rmSync(bins, { recursive: true, force: true });
  if (isAbsolute(python)) {
    mkdirSync(bins);
    symlinkSync(python, join(bins, "python3"));
    process.env.PATH = `${bins}:${process.env.PATH}`;
  }
  const cwd = process.cwd();
  process.chdir("build");
  try {
    await execute(graph, goals.length > 0 ? goals : ["all"], {
      buildType,
      jobs: jobsOf(options),
      verbose: !!process.env.V,
    });
  } finally {
    process.chdir(cwd);
    rmSync(bins, { recursive: true, force: true });
  }
}

// `bun x` goes on to run the node-gyp package when this exits with `handOverCode`.
const [handOverCode, ...argv] = process.argv.slice(1);
const { options, commands } = parseArguments(argv);
let hasStartedCompiling = false;
process.exitCode = 1;

try {
  const { directory } = options;
  if (
    commands.length === 0 ||
    commands.some(({ name }) => !["clean", "configure", "build", "rebuild"].includes(name)) ||
    (directory && !statSync(directory, { throwIfNoEntry: false })?.isDirectory())
  ) {
    process.exit(Number(handOverCode));
  }
  if (directory) process.chdir(directory);

  // What `rebuild` stands for runs after the other commands.
  for (const { name, args } of commands) {
    if (name === "clean") rmSync("build", { recursive: true, force: true });
    else if (name === "configure") await configure(options, args);
    else if (name === "build") await build(options, args);
    else commands.push({ name: "clean", args: [] }, { name: "configure", args }, { name: "build", args: [] });
  }
  process.exitCode = 0;
} catch (error) {
  const message = error instanceof Unsupported ? `${error.message} is not supported` : (error as Error).message;
  // The value in `--disturl <url>` is an argument for gyp or make.
  const reason = message.replace(/(?<=:\/\/)\S*@/g, "***@");
  if (error instanceof GypError || hasStartedCompiling) {
    console.error(`error: ${reason}`);
  } else if (commands.some(({ name }) => name === "configure" || name === "rebuild")) {
    rmSync(planPath, { force: true });
    console.error(`note: using the node-gyp package: ${reason}`);
    process.exitCode = Number(handOverCode);
  } else if (existsSync(planPath) && !existsSync("build/Makefile")) {
    console.error(`error: ${reason}\nnote: run \`node-gyp configure\` in the same command as \`build\``);
  } else {
    process.exitCode = Number(handOverCode);
  }
}
