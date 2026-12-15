/**
 * `[engine check]` in a commit's subject: does a second machine compile the same engine as build-bun, and how long does
 * Bun take from its archive? `build <build args…>` is that machine, `report <targets…>` compares.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { EngineManifest } from "../../scripts/build/engine-cli.ts";
import { reportAnnotationToBuildkite } from "../../scripts/buildkite.ts";

interface Measured extends EngineManifest {
  pack: number;
  fromArchive: number;
  bytes: number;
}

const run = (program: string, ...args: string[]) => execFileSync(program, args, { stdio: "inherit" });
const read = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;
const [command, ...args] = process.argv.slice(2);

if (command === "build") {
  // The one build-bun takes: debug info has its path.
  const windows = args.includes("--os=windows") ? `-windows-${args.includes("--arch=x64") ? "x64" : "aarch64"}` : "";
  const buildDir = `build/release${args.includes("--asan=on") ? "-asan" : ""}${windows}`;
  const seconds = (...more: string[]) => {
    rmSync(buildDir, { recursive: true, force: true });
    const start = performance.now();
    run("node", "scripts/build.ts", ...args, "--buildkite=off", "--engine-cache=build/engines", ...more);
    return Math.round((performance.now() - start) / 1000);
  };
  const pack = seconds("--target=engine-archive");
  const manifest = read<EngineManifest>(`${buildDir}/engine-manifest.json`);
  const bytes = statSync(`build/engines/engine-${manifest.key}.tar.gz`).size;
  const measured: Measured = { ...manifest, pack, bytes, fromArchive: seconds() };
  writeFileSync("engine-check.json", JSON.stringify(measured));
  run("buildkite-agent", "artifact", "upload", "engine-check.json");
} else {
  const rows = ["| target | key | same files | compile and pack | Bun from the archive | archive |", "|-|-|-|-|-|-|"];
  const notes: string[] = [];
  for (const target of args) {
    const download = <T>(name: string, step: string) => {
      const dir = `build/engine-check/${target}`;
      mkdirSync(dir, { recursive: true });
      run("buildkite-agent", "artifact", "download", name, dir, "--step", `${target}-${step}`);
      return read<T>(`${dir}/${name}`);
    };
    try {
      const first = download<EngineManifest>("engine-manifest.json", "build-bun");
      const second = download<Measured>("engine-check.json", "engine-check");
      const paths = Object.keys({ ...first.files, ...second.files });
      const differing = paths.filter(path => first.files[path] !== second.files[path]);
      const key = first.key === second.key ? first.key.slice(0, 10) : "differs";
      rows.push(
        `| ${target} | ${key} | ${paths.length - differing.length}/${paths.length} | ${second.pack}s | ${second.fromArchive}s | ${Math.round(second.bytes / 1e6)} MB |`,
      );
      if (key === "differs") notes.push(`- ${target}: ${first.key} and ${second.key}`);
      if (differing.length > 0) notes.push(`- ${target}: ${differing.slice(0, 8).join(", ")}`);
    } catch (error) {
      notes.push(`- ${target}: ${(error as Error).message}`);
    }
  }
  const content = [...rows, "", ...notes].join("\n");
  console.log(content);
  reportAnnotationToBuildkite({
    context: "engine-check",
    label: "engine check",
    content,
    style: notes.length > 0 ? "error" : "info",
  });
  process.exitCode = notes.length > 0 ? 1 : 0;
}
