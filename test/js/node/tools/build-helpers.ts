// What the build of Node.js makes for its tests: two programs beside the executable, and two addons of test/addons.
import { bunEnv, isMacOS } from "harness";
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { compilerFor, findNodeDir } from "../../../napi/node-napi-tests/harness";

const suite = join(import.meta.dir, "../test");
const nodeDir = findNodeDir();
if (!nodeDir) throw new Error("The cache of node-gyp does not have the headers of Node.js");
const headers = join(nodeDir, "include", "node");

const addon = ["-shared", "-fPIC", `-I${headers}`, "-DNODE_GYP_MODULE_NAME=binding"];
if (isMacOS) addon.push("-undefined", "dynamic_lookup");
const besideExecutable = (name: string) => join(dirname(process.execPath), name);
const bindingOf = (name: string) => join(suite, "addons", name, "build/Release/binding.node");

for (const [source, output, flags] of [
  ["nop/nop.c", besideExecutable("nop"), []],
  ["overlapped-checker/main_unix.c", besideExecutable("overlapped-checker"), []],
  ["addons/hello-world/binding.cc", bindingOf("hello-world"), ["-std=gnu++20", ...addon]],
  ["addons/not-a-binding/not_a_binding.c", bindingOf("not-a-binding"), addon],
] as const) {
  if (existsSync(output)) continue;
  mkdirSync(dirname(output), { recursive: true });
  const temporary = `${output}.${process.pid}.tmp`;
  const cmd = [compilerFor(source.endsWith(".cc")), ...flags, join(suite, source), "-o", temporary];
  const { success } = Bun.spawnSync({ cmd, env: bunEnv, stdio: ["ignore", "inherit", "inherit"] });
  if (!success) throw new Error(`Failed: ${cmd.join(" ")}`);
  renameSync(temporary, output);
}
