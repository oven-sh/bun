/**
 * The engine (vendor/jsc and ICU) as an archive of what its edges wrote, named by a key of those edges. Where the
 * archive exists, one edge that unpacks it takes their place. Every other command of the graph stays as it is.
 */

import { hash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, join, sep } from "node:path";
import { pins } from "./ci-images/spec.ts";
import type { Config } from "./config.ts";
import { buildsIcu, builtIcu } from "./deps/icu.ts";
import type { EngineList } from "./engine-cli.ts";
import type { Edge, Graph } from "./graph.ts";
import { jscTreePath } from "./jsc-tree.ts";
import { quoteArgs, slash } from "./shell.ts";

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

const inputsOf = (edge: Edge) => [...edge.inputs, ...edge.implicitInputs, ...edge.orderOnlyInputs];

function engineKey(n: Graph, cfg: Config, edges: Edge[], files: string[]): string {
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
    JSON.stringify(cfg.darwin ? pins.macosSdk : cfg.windows ? pins.windowsSysroot : null),
    ...edges
      .filter(edge => edge.rule !== "phony")
      .map(edge => n.commandLine({ ...edge, env: { ...edge.env, BUN_BUILD_DEPFILE: "" } })),
    ...sources.flatMap(path => [path, n.files.get(path) ?? readFileSync(path, "utf8")]),
  ];
  const text = parts.join("\0").replaceAll(cfg.cacheDir, "<cache>").replaceAll(cfg.buildDir, "<build>");
  return hash("sha256", text.replaceAll(cfg.cwd, "<repo>"));
}

/** Call it last: what goes into the archive is what the rest of the graph reads. */
export function emitEngineCache(n: Graph, cfg: Config, part: EnginePart): void {
  // A step that checks Bun's own sources has to run either way.
  const src = join(cfg.cwd, "src") + sep;
  const edges = part.edges.filter(edge => !inputsOf(edge).some(path => path.startsWith(src)));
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
  const inBuildDir = (paths: string[]) => paths.map(path => slash(n.rel(path)));
  const contents = {
    files: inBuildDir(outputs),
    directories: inBuildDir(buildsIcu(cfg) ? [builtIcu(cfg).headers] : []),
    compiledWith: inBuildDir(generated),
  };
  const key = hash("sha256", engineKey(n, cfg, edges, [...part.files, script]) + JSON.stringify(contents)).slice(0, 40);
  const list = n.file("engine-list.json", JSON.stringify({ key, ...contents } satisfies EngineList));
  const manifest = n.abs("engine-manifest.json");
  const archive = join(cfg.engineCache ?? cfg.buildDir, `engine-${key}.tar.gz`);
  const step = (command: string, outputs: string[], inputs: string[]) =>
    n.build({
      rule: "dep_gen",
      outputs,
      inputs: [script, list, ...inputs],
      vars: {
        name: "engine",
        cwd: cfg.buildDir,
        desc: `engine ${command}`,
        cmd: `${cfg.jsRuntime} ${quoteArgs([script, command, archive], cfg.host.os === "windows")}`,
      },
    });

  if (cfg.engineCache !== undefined && existsSync(archive)) {
    n.removeEdges(engine);
    step("unpack", [manifest, ...outputs], [archive, ...generated]);
    n.phony("WebKit", outputs);
  } else {
    step("manifest", [manifest], [...outputs, ...generated]);
    step("pack", [archive], [manifest]);
  }
  n.phony("engine-archive", [archive]);
}
