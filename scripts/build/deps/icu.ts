/** ICU4C for vendor/jsc: headers and data for Bun, whose code is src/icu, and code for JSC's own programs. macOS has its own. */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config.ts";
import { jscTreePath } from "../jsc-tree.ts";
import { quote } from "../shell.ts";
import { depBuildDir, groupCompileFlags, type Dependency, type GenStep } from "../source.ts";

const ZSTD_VERSION = "1.5.7";
const ZSTD_SHA256 = "eb33e51f49a15e023950cd7825ca74a4a2b43db8354825ac24fc1b7ee09e6fa3";

export const buildsIcu = (cfg: Config): boolean => cfg.vendoredJsc && !cfg.darwin;

function layout(cfg: Config) {
  const settings = join(cfg.cwd, jscTreePath, "icu");
  const pin = JSON.parse(readFileSync(join(settings, "source.json"), "utf8")) as { version: string; sha256: string };
  const dat = `source/data/in/icudt${parseInt(pin.version)}l.dat`;
  return { ...pin, settings, dat, icu: join(cfg.cacheDir, `icu-${pin.version}`) };
}
const zstdDir = (cfg: Config) => join(cfg.cacheDir, `zstd-${ZSTD_VERSION}`);

export const icuSources: Dependency = {
  name: "icu",
  enabled: buildsIcu,
  source: cfg => {
    const { version, sha256, icu } = layout(cfg);
    const url = `https://github.com/unicode-org/icu/releases/download/release-${version}/icu4c-${version}-sources.tgz`;
    return { kind: "prebuilt", url, sha256, identity: sha256, destDir: icu };
  },
  build: () => ({ kind: "none" }),
  provides: cfg => ({ libs: [], includes: [], files: [layout(cfg).dat] }),
};

/** For the program that compresses ICU's data. Pinned, because its output differs between versions. $BUN_ZSTD names an installed one. */
export const zstdSources: Dependency = {
  name: "zstd",
  enabled: buildsIcu,
  source: cfg => ({
    kind: "prebuilt",
    url: `https://github.com/facebook/zstd/releases/download/v${ZSTD_VERSION}/zstd-${ZSTD_VERSION}.tar.gz`,
    sha256: ZSTD_SHA256,
    identity: ZSTD_SHA256,
    destDir: zstdDir(cfg),
  }),
  build: () => ({ kind: "none" }),
  provides: () => ({ libs: [], includes: [], files: ["lib/zstd.h"] }),
};

export function builtIcu(cfg: Config): { dir: string; headers: string; header: string; data: string; code: string } {
  const dir = join(depBuildDir(cfg, "WebKit"), "icu");
  const lib = (name: string) => join(dir, `${cfg.libPrefix}${name}${cfg.libSuffix}`);
  const headers = join(dir, "include", "unicode");
  return { dir, headers, header: join(headers, "uvernum.h"), data: lib("icudata"), code: lib("icu") };
}

/**
 * The C decoder, for JSC's programs on Windows. Elsewhere they link Bun's, whose crates have unused references to Bun's
 * C++: lld-link reports those before it drops them.
 */
export function zstdDecoder(cfg: Config): { lib: string; include: string } | undefined {
  if (!buildsIcu(cfg) || !cfg.windows) return undefined;
  return { lib: join(builtIcu(cfg).dir, "unzstd.lib"), include: join(zstdDir(cfg), "lib") };
}

export function icuSteps(cfg: Config): GenStep[] {
  const { settings, icu, dat } = layout(cfg);
  const built = builtIcu(cfg);
  const q = (path: string) => quote(path, cfg.host.os === "windows");
  const script = join(cfg.cwd, "scripts", "build", "icu-cli.ts");
  const zstd = join(built.dir, `zstd${cfg.host.exeSuffix}`);
  const patches = readdirSync(settings)
    .filter(name => name.endsWith(".patch"))
    .sort()
    .map(name => join(settings, name));
  const step = (
    name: string,
    output: string,
    inputs: string[],
    args: string[],
    env: Record<string, string> = {},
  ): GenStep => ({
    outputs: [output],
    inputs: [script, ...inputs],
    inputsAreComplete: true,
    cwd: cfg.buildDir,
    cmd: [cfg.bun, script, name, output, ...args],
    env: { AR: q(cfg.ar), ...env },
    desc: `ICU ${name}`,
  });
  // No LTO: for Windows arm64 it miscompiles the weak hook of udata.cpp.
  const flags = groupCompileFlags({ ...cfg, lto: false }, icu, {
    cxxflags: [
      ...(cfg.windows ? ["/std:c++20", "/GR", "/O1", "/Brepro"] : ["-std=c++20", "-frtti", "-Os", "-g0"]),
      ...["-w", "-DU_STATIC_IMPLEMENTATION", "-DU_ALL_IMPLEMENTATION", "-DUCONFIG_NO_LEGACY_CONVERSION=1"],
    ],
  }).cxx;
  const data = [join(icu, dat), join(settings, "keep-raw.txt"), process.env.BUN_ZSTD || zstd];
  const CC = [
    q(cfg.cc),
    ...groupCompileFlags({ ...cfg, lto: false }, icu, { cflags: cfg.windows ? ["/Brepro"] : [] }).c,
    "-w",
  ].join(" ");
  const zstdHeader = join(zstdDir(cfg), "lib", "zstd.h");
  const decoder = zstdDecoder(cfg);
  return [
    // The programs wait for this step, and with `decoder` they include zstd.h.
    step("headers", built.header, [join(icu, dat), ...(decoder ? [zstdHeader] : [])], [icu]),
    step("compressor", zstd, [zstdHeader], [zstdDir(cfg)], { CC: q(cfg.hostCc) }),
    ...(decoder ? [step("decoder", decoder.lib, [zstdHeader], [zstdDir(cfg)], { CC })] : []),
    step("data", built.data, data, data, { CC }),
    step("code", built.code, [join(icu, dat), ...patches], [icu, ...patches], { CC: [q(cfg.cxx), ...flags].join(" ") }),
  ];
}
