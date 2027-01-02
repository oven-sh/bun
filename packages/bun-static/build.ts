// bun run build: fills dist/, which makes all later builds of programs faster. See src/dist.ts.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { startCompilerIn } from "./src/bootstrap";
import { refuseOtherBun } from "./src/checkout";
import { compileWithRuntime, copyRuntime } from "./src/compile";
import { currentDist, DIST, isWhole, seal } from "./src/dist";
import { buildEngines } from "./src/engines";
import { commandFor, HOME } from "./src/home";
import { compileStocks } from "./src/parts/stock";
import { precompileLibrary } from "./src/precompile";
import { store } from "./src/stored";

/** Each writes its files to the directory, which is renamed afterwards. A step may use the products of those before it. */
const STEPS: ((directory: string) => unknown)[] = [
  async directory => Promise.all(await startCompilerIn(directory, "cli.ts")),
  compileStocks,
  async directory => {
    // The directory may be inside node_modules, and then the executable would have its path.
    using temporary = mkdtempDisposableSync(join(tmpdir(), "bun-static-"));
    await copyRuntime(join(temporary.path, "runtime"));
    copyFileSync(join(temporary.path, "runtime"), join(directory, "runtime"));
    store(join(directory, "runtime"));
  },
  directory => buildEngines(directory, compileWithRuntime),
  precompileLibrary,
];

// Other variables, Bun's flags, and the .env or bunfig.toml of a directory would end up in every program.
const PASSED_ON = /^(BUN_DEBUG_|LD_|(\w+SAN_OPTIONS|BUN_STATIC_STATS|PATH)$)/;
if (process.argv[2] !== "--isolated") {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => PASSED_ON.test(name)));
  const temporary = realpathSync(tmpdir());
  // AOT takes whatever is inside node_modules for part of a package.
  if (!temporary.split("/").includes("node_modules")) env.TMPDIR = temporary;
  process.chdir(HOME.sources);
  process.execve!(HOME.bun, [HOME.bun, import.meta.path, "--isolated"], { ...env, BUN_STATIC_DIST: DIST });
}

refuseOtherBun();
const directory = currentDist();
if (existsSync(directory) && !(isWhole(directory) && isWhole(directory, "hashes")))
  rmSync(directory, { recursive: true, force: true });
if (!existsSync(directory)) {
  const unfinished = (HOME.dist = `${directory}.${crypto.randomUUID()}`);
  mkdirSync(unfinished, { recursive: true });
  try {
    for (const step of STEPS) await step(unfinished);
    // The file system may refuse to run it.
    const env = { ...process.env, BUN_STATIC_HOME: JSON.stringify(HOME) };
    const { stderr } = Bun.spawnSync(commandFor("cli", join(unfinished, "compiler")), { env });
    if (!stderr.includes("usage:")) throw new Error(`the compiled compiler does not run: ${stderr}`);
    if (currentDist() !== directory) throw new Error("the sources have changed meanwhile");
    seal(unfinished);
    renameSync(unfinished, directory);
  } catch (error) {
    // Another such command may have been faster.
    if (!existsSync(directory)) throw error;
  } finally {
    rmSync(unfinished, { recursive: true, force: true });
  }
}
/** Another such command may be filling it. */
const isUnderWay = (name: string) =>
  name.includes(".") && (statSync(join(DIST, name), { throwIfNoEntry: false })?.mtimeMs ?? 0) > Date.now() - 3600e3;
for (const name of readdirSync(DIST))
  if (/^[\da-f]{16}(\.[\da-f-]{36})?$/.test(name) && name !== basename(directory) && !isUnderWay(name))
    rmSync(join(DIST, name), { recursive: true, force: true });
