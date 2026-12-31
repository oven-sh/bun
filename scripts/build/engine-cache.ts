/**
 * The engine (vendor/jsc and ICU) as an archive of what its edges wrote, named by a key of those edges. Where the
 * archive exists, one edge that unpacks it takes their place. Every other command of the graph stays as it is.
 */

import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, join, sep } from "node:path";
import { pins } from "./ci-images/spec.ts";
import { MIN_OSX_DEPLOYMENT_TARGET, type Config } from "./config.ts";
import { buildsIcu, builtIcu } from "./deps/icu.ts";
import type { EngineList } from "./engine-cli.ts";
import { assetUrl, cachedRecord, engineCacheDir, unusableKey } from "./engine-store.ts";
import { computeDepFlags } from "./flags.ts";
import type { Edge, Graph } from "./graph.ts";
import { jscTreePath } from "./jsc-tree.ts";
import { quoteArgs, slash } from "./shell.ts";
import { toolchainOverride } from "./tools.ts";

/** The engine's edges, and the files that configure writes for them. */
export interface EnginePart {
  edges: Edge[];
  files: string[];
}

export function asPartOf<T>(part: EnginePart, n: Graph, emit: () => T): T {
  const before = { edges: n.edges.length, files: n.files.size };
  const result = emit();
  part.edges.push(...n.edges.slice(before.edges));
  if (n.files.size > before.files) {
    part.files.push(...[...n.files.keys()].slice(before.files).filter(path => n.files.get(path) !== undefined));
  }
  return result;
}

const sdkPins = (cfg: Config) => (cfg.darwin ? pins.macosSdk : cfg.windows ? pins.windowsSysroot : null);
const inputsOf = (edge: Edge) => [...edge.inputs, ...edge.implicitInputs, ...edge.orderOnlyInputs];

/** For CI's builds: the same key is the same bytes. */
function exactKey(n: Graph, cfg: Config, edges: Edge[], files: string[]): string {
  const tree = join(cfg.cwd, jscTreePath) + sep;
  // A fetch is decided by the checksum in its command.
  const read = edges.filter(edge => edge.rule !== "dep_fetch_prebuilt").flatMap(inputsOf);
  // unified-sources.json is configure's own cache, by absolute paths.
  const sources = [...new Set([...files, ...read])].filter(
    path => !path.startsWith(tree) && n.producer(path) === undefined && basename(path) !== "unified-sources.json",
  );
  const parts = [
    cfg.jscHash,
    // The sysroots and the generators' interpreters. The name of a CI image is a hash of what is on it.
    process.env.BUN_CI_IMAGE ?? hostname(),
    JSON.stringify(sdkPins(cfg)),
    ...edges
      .filter(edge => edge.rule !== "phony")
      .map(edge => n.commandLine({ ...edge, env: { ...edge.env, BUN_BUILD_DEPFILE: "" } })),
    ...sources.flatMap(path => [path, n.files.get(path) ?? readFileSync(path, "utf8")]),
  ];
  const text = parts.join("\0").replaceAll(cfg.cacheDir, "<cache>").replaceAll(cfg.buildDir, "<build>");
  return hash("sha256", text.replaceAll(cfg.cwd, "<repo>"));
}

const wordsOf = (flags: string): string[] => flags.match(/(?:"[^"]*"|'[^']*'|\S)+/g) ?? [];

/**
 * For developers' builds, which take what CI cross-compiled with their options: it leaves out where the tools and the
 * SDK are. Commands are spelled differently on each host, so the scripts that write them stand in for them.
 */
function portableKey(n: Graph, cfg: Config, edges: Edge[], files: string[]): string {
  const ofHost = { crossTarget: undefined, sysroot: undefined, winsysroot: undefined, osxSysroot: undefined };
  const common = new Set(wordsOf(Object.values(computeDepFlags(cfg)).flat().join(" ")));
  const own = [...new Set(edges.map(edge => edge.vars.cxxflags ?? edge.vars.cflags ?? ""))].flatMap(wordsOf);
  const scripts = ["compile.ts", "deps/webkit.ts", "deps/icu.ts", "icu-cli.ts", "engine-cli.ts"];
  return JSON.stringify(
    [
      [cfg.jscHash, cfg.os, cfg.arch, pins.llvm.version, sdkPins(cfg)],
      // A Mac builds for its own version, and links what was compiled for the oldest.
      cfg.darwin && (cfg.crossTarget === undefined ? MIN_OSX_DEPLOYMENT_TARGET : cfg.osxDeploymentTarget),
      computeDepFlags({ ...cfg, ...ofHost }),
      [...new Set(own)].filter(word => !common.has(word) && !word.startsWith("-I")).sort(),
      files
        .filter(path => /^(cmakeconfig\.h|mach_excServer\.c|MachExceptionsServer\.h)$/.test(basename(path)))
        .map(path => n.files.get(path)),
      scripts.map(name => `${name} ${hash("sha256", readFileSync(join(import.meta.dirname, name)))}`),
    ],
    null,
    1,
  );
}

export interface EngineOutput {
  key: string;
  isPublished: boolean;
  fromArchive: boolean;
}

/** Call it last: what goes into the archive is what the rest of the graph reads. */
export function emitEngineCache(n: Graph, cfg: Config, part: EnginePart): EngineOutput {
  // A step that checks Bun's own sources has to run either way. A link only reads a linker script there.
  const src = join(cfg.cwd, "src") + sep;
  const edges = part.edges.filter(edge => edge.rule === "link" || !inputsOf(edge).some(path => path.startsWith(src)));
  const engine = new Set(edges);
  const isEngines = (path: string) => engine.has(n.producer(path)!);
  const unique = (paths: string[]) => [...new Set(paths)].sort();
  const outputs = unique(
    n.edges
      .filter(edge => !engine.has(edge))
      .flatMap(inputsOf)
      .filter(isEngines),
  );
  // Not what a link waits for: macho-postlink decides nothing that is in the archive.
  const generated = unique(
    edges
      .filter(edge => edge.rule !== "link")
      .flatMap(inputsOf)
      .filter(path => n.producer(path) !== undefined && !isEngines(path)),
  );

  const script = join(import.meta.dirname, "engine-cli.ts");
  const inBuildDir = (paths: string[]) => paths.map(path => slash(n.rel(path))).sort();
  const contents = {
    files: inBuildDir(outputs),
    directories: inBuildDir(buildsIcu(cfg) ? [builtIcu(cfg).headers] : []),
    compiledWith: inBuildDir(generated),
  };
  const keyOf =
    !cfg.ci && toolchainOverride.llvm === undefined && (cfg.darwin || cfg.windows || cfg.abi === "gnu")
      ? portableKey
      : exactKey;
  const hashed = `${keyOf(n, cfg, edges, [...part.files, script])}\n${JSON.stringify(contents, null, 1)}\n`;
  const key = hash("sha256", hashed).slice(0, 40);
  n.file("engine-key.txt", hashed);
  const list = n.file("engine-list.json", JSON.stringify({ key, ...contents } satisfies EngineList));
  const manifest = n.abs("engine-manifest.json");
  const step = (command: string, outputs: string[], inputs: string[], ...args: string[]) =>
    n.build({
      rule: "dep_gen",
      outputs,
      inputs: [script, list, ...inputs],
      vars: {
        name: "engine",
        cwd: cfg.buildDir,
        desc: `engine ${command}`,
        cmd: `${cfg.jsRuntime} ${quoteArgs([script, command, ...args], cfg.host.os === "windows")}`,
      },
    });

  const record = cfg.engineStore && cachedRecord(cfg.engineStore, cfg.cacheDir, key);
  const fromArchive = record !== undefined && unusableKey(cfg.buildDir) !== key;
  if (fromArchive) {
    const name = `${record.sha256}.tar.gz`;
    n.removeEdges(engine);
    step(
      "unpack",
      [manifest, ...outputs],
      generated,
      join(engineCacheDir(cfg.cacheDir), name),
      assetUrl(cfg.engineStore!, key, name),
      record.sha256,
    );
    n.phony("WebKit", outputs);
  } else {
    const archive = n.abs(`engine-${key}.tar.gz`);
    step("manifest", [manifest], [...outputs, ...generated]);
    step("pack", [archive], [manifest], archive);
    n.phony("engine-archive", [archive]);
  }
  return { key, isPublished: record !== undefined, fromArchive };
}
