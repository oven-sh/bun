// `bun test --isolate` gives each test file a fresh realm. A native addon is loaded once for the process, so it can carry an object from one to the next.
import { expect } from "bun:test";
import { rmSync, writeFileSync } from "fs";
import { bunEnv, isWindows, tempDir } from "harness";
import { dirname, join, resolve } from "path";
import { cCompiler, without } from "./capabilities";
import { spawned, unsupported } from "./commands";
import { afterAll, beforeAll } from "./default-timeout";

export async function buildAddon(source: string, addon: string) {
  const folder = dirname(addon);
  writeFileSync(join(folder, "addon.c"), source);
  const functionsOfTheHost = join(folder, "functions-of-the-host.h");
  if (isWindows) {
    const called = new Set(source.match(/\bnapi_\w+(?=\()/g));
    writeFileSync(
      functionsOfTheHost,
      `#include <node_api.h>\nvoid* GetModuleHandleW(const void*);\nvoid* GetProcAddress(void*, const char*);\n#define HOST(function) ((__typeof__(&function))GetProcAddress(GetModuleHandleW(NULL), #function))\n` +
        [...called].map(name => `#define ${name} HOST(${name})\n`).join(""),
    );
  }
  const compile = await spawned(
    [
      cCompiler!,
      "-shared",
      ...(isWindows ? ["-include", functionsOfTheHost] : ["-fPIC"]),
      ...(process.platform === "darwin" ? ["-undefined", "dynamic_lookup"] : []),
      "-I" + resolve(import.meta.dir, "../../../src/runtime/napi"),
      join(folder, "addon.c"),
      "-o",
      addon,
    ],
    folder,
    bunEnv,
  );
  expect({ stderr: compile.stderr, exitCode: compile.exitCode }).toEqual({
    stderr: expect.not.stringContaining("error"),
    exitCode: 0,
  });
}

const carrierSource = `#include <node_api.h>
static napi_ref kept;
NAPI_MODULE_INIT() {
  napi_value carrier;
  if (!kept) {
    napi_create_object(env, &carrier);
    napi_create_reference(env, carrier, 1, &kept);
  }
  napi_get_reference_value(env, kept, &carrier);
  napi_set_named_property(env, exports, "carrier", carrier);
  return exports;
}
`;

/** The text of an expression whose value is the same object in every realm. The tests that use it need a C compiler. */
export function makeCarrier(): string {
  if (without("C compiler") || unsupported) return "undefined";
  const folder = String(tempDir("aot-carrier", {}));
  const addon = join(folder, "carrier.node");
  beforeAll(() => buildAddon(carrierSource, addon));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  return `(addon => (process.dlopen(addon, ${JSON.stringify(addon)}), addon.exports.carrier))(Object({ exports: {} }))`;
}
