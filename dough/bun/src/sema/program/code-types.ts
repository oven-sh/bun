"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { contains } from "../../bun-core/string/immutable.ts";
import type { OfUsize } from "../../common/manuals.ts";
import type { Loaded, Module } from "../program.ts";
import type { CodeTarget } from "./code-load.ts";
import { type DynHost, type Options, type Resolver, type SmallMemo, isJavascriptFile, isSamePath } from "../resolve.ts";
import { projectResolversResolverFor } from "../resolve/project-resolvers.ts";

export function resolverOfGovernedModule(
  projectResolvers: SmallMemo<usize, Pinned<Resolver>, typeof OfUsize>,
  program: Pinned<Resolver>,
  module: Pinned<Module>,
): [Pinned<Resolver>, Bytes] {
  const [resolver, from] = program.redirectForResolution(module.path.pretty);
  const options = module.redirectForResolution;
  if (options !== null && referencedProjectOptions(program.options, resolver) === null)
    return [projectResolversResolverFor(projectResolvers, program, options), from];
  return [resolver, from];
}

export function predictedTypeFiles(host: DynHost, loaded: Pinned<Loaded>): Vec<[Bytes, boolean]> {
  const all = loaded.references.all();
  const resolutions = loaded.imports.all();
  const vec = pinned(new Vec<[Bytes, boolean]>());
  for (const item of all) vec.push([item[0], item[1]]);
  for (const resolution of resolutions) {
    if (!(
      resolution.shouldAddFile &&
      resolution.unsupportedExtension === null &&
      !(contains(resolution.path, letters("/node_modules/")) && isJavascriptFile(host, resolution.path))
    ))
      continue;
    vec.push([resolution.path, false]);
  }
  return vec.moved();
}

function referencedProjectOptions(programOptions: Pinned<Options>, resolver: Pinned<Resolver>): Pinned<Options> | null {
  const options = resolver.options;
  return programOptions.referencedOptions.all().find(item => item === options) ?? null;
}

export function isSameFile(host: DynHost, found: Bytes, target: CodeTarget): boolean {
  "use inline";
  if (target.key.loader !== 0) return false;
  const codeFile = target.key.path;
  return isSame(codeFile, found) || isSamePath(host.realpath(found).bytes(), host.realpath(codeFile).bytes(), host.isCaseSensitive());
}
