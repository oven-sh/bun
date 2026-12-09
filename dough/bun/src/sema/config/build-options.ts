"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, isSame, isText } from "../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { ThrownVecConfigError } from "../../common/records.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import {
  type ConfigError,
  List,
  type Project,
  Raw,
  mergeCompilerOptions,
  parseConfig,
  projectFromRaw,
  resolveConfigFileNameOfProjectReference,
  startsWithConfigDirTemplate,
  substituteIfTemplate,
} from "../config.ts";
import { type Json, JsonKind, TsConfigSourceFile, getValueOfJson_2, jsonAsStr, jsonIntoString } from "../json.ts";
import { type DynHost, ancestors, displayedPath, getRootLength, isSamePath, join, parentDirectory, pathIsRelative } from "../resolve.ts";
import { Session } from "../session.ts";

const IS_REMOVED_AND_MEANS_NOTHING_TABLE: Lasting<Bytes[]> = [letters("amd"), letters("umd"), letters("system")];
const IS_REMOVED_AND_MEANS_NOT_NODE_ETC: Lasting<Bytes[]> = [letters("node"), letters("node10"), letters("classic")];

const enum RootFiles {
  Listed,
  Unlisted,
  Skipped,
}

export function compileBuildOverrides(): Vec<[Pinned<Buf>, Json]> {
  return vecOf<[Pinned<Buf>, Json]>([
    [Buf.ofText("noEmit"), { kind: JsonKind.Bool, value: true }],
    [Buf.ofText("allowImportingTsExtensions"), { kind: JsonKind.Bool, value: true }],
    [Buf.ofText("noCheck"), { kind: JsonKind.Bool, value: false }],
    [Buf.ofText("traceResolution"), { kind: JsonKind.Bool, value: false }],
  ]);
}

const OUTPUT_OPTIONS: Lasting<Bytes[]> = [
  letters("charset"),
  letters("declarationDir"),
  letters("declarationMap"),
  letters("emitDeclarationOnly"),
  letters("importHelpers"),
  letters("importsNotUsedAsValues"),
  letters("incremental"),
  letters("inlineSourceMap"),
  letters("inlineSources"),
  letters("mapRoot"),
  letters("noImplicitUseStrict"),
  letters("out"),
  letters("outDir"),
  letters("outFile"),
  letters("prepend"),
  letters("preserveValueImports"),
  letters("rootDir"),
  letters("sourceMap"),
  letters("sourceRoot"),
  letters("tsBuildInfoFile"),
];

function isRemovedAndMeansNothing(option: [Pinned<Buf>, Json]): boolean {
  const all = option[0];
  if (isText(all.bytes(), "downlevelIteration")) return true;
  if (
    isText(all.bytes(), "alwaysStrict") ||
    isText(all.bytes(), "esModuleInterop") ||
    isText(all.bytes(), "allowSyntheticDefaultImports")
  ) {
    const x = option[1];
    if (x.kind === JsonKind.Bool && !x.value) return true;
    return false;
  }
  if (isText(all.bytes(), "target")) {
    const bytess: Lasting<Bytes[]> = [letters("es5")];
    const written = jsonAsStr(option[1]);
    return written !== null && bytess.some(x => eqIgnoreAsciiCase(written, x));
  }
  if (isText(all.bytes(), "module")) {
    const values = IS_REMOVED_AND_MEANS_NOTHING_TABLE;
    const written = jsonAsStr(option[1]);
    return written !== null && values.some(x => eqIgnoreAsciiCase(written, x));
  }
  if (isText(all.bytes(), "moduleResolution")) {
    const values = IS_REMOVED_AND_MEANS_NOT_NODE_ETC;
    const written = jsonAsStr(option[1]);
    return written !== null && values.some(x => eqIgnoreAsciiCase(written, x));
  }
  return false;
}

const UNKNOWN_OPTION_CODE: u32 = 5023;

export function loadForBuild(host: DynHost, session: Pinned<Session>, path: Bytes): Project {
  return load(host, session, path, RootFiles.Listed);
}

export function loadForBuildWithUnlistedFiles(host: DynHost, session: Pinned<Session>, path: Bytes): Project {
  "use inline";
  const project = pinned(load(host, session, path, RootFiles.Unlisted));
  if (project.references.length !== 0) project.listFiles(host);
  return project.moved();
}

export function loadOptionsForBuild(host: DynHost, session: Pinned<Session>, path: Bytes): Project {
  return load(host, session, path, RootFiles.Skipped);
}

function loadReferencedProjects(host: DynHost, project: Pinned<Project>, load: (a: Bytes) => Pinned<Project> | null): Vec<Pinned<Project>> {
  const isCaseSensitive = host.isCaseSensitive();
  const seen = pinned(vecOf<Pinned<Buf>>([project.configPath.clone()]));
  const all = project.references.all();
  const pending = pinned(new Vec<Pinned<Buf>>());
  pending.reserve(all.length);
  for (let i = all.length - 1; i >= 0; i--) pending.push(resolveConfigFileNameOfProjectReference(all[i].path.bytes()));
  const projects = pinned(new Vec<Pinned<Project>>());
  while (pending.length > 0) {
    const path = pending.pop();
    if (seen.all().some(x => isSamePath(x.bytes(), path.bytes(), isCaseSensitive))) continue;
    seen.push(path.clone());
    const referenced = load(path.bytes());
    if (referenced !== null) {
      const projectReferences = referenced.references.all();
      const vec = pinned(new Vec<Pinned<Buf>>());
      vec.reserve(projectReferences.length);
      for (let i = projectReferences.length - 1; i >= 0; i--) {
        vec.push(resolveConfigFileNameOfProjectReference(projectReferences[i].path.bytes()));
      }
      pending.add(vec.all());
      projects.push(referenced);
    }
  }
  return projects.moved();
}

export function loadReferencedProjectsForBuild(host: DynHost, solution: Pinned<Project>): Vec<Pinned<Project>> {
  return loadReferencedProjects(host, solution, path => {
    let kept: Pinned<Session> | null = null;
    try {
      try {
        const session = pinned(Session.new());
        kept = session;
        return loadForBuild(host, session, path);
      } catch (e) {
        if (!(e instanceof ThrownVecConfigError)) throw e;
        return null;
      }
    } finally {
      if (kept !== null) kept.drop();
    }
  });
}

function findOutputsOfReferencedProjects(host: DynHost, project: Pinned<Project>): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const referenced = pinned(
    loadReferencedProjects(host, project, path => {
      const session = pinned(Session.new());
      const errors = pinned(new Records<ConfigError>());
      using session2: Pinned<Session> = session;
      const raw = parseConfig(host, session, path, errors);
      if (raw === null) return null;
      skipRootFiles(raw);
      return projectFromRaw(host, session, path, parentDirectory(path), raw, errors);
    }),
  );
  const all = referenced.all();
  const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (const item of all) {
    const f = (referenced: Pinned<Project>): [Pinned<Buf>, Pinned<Buf>] | null => {
      const options = referenced.options;
      const bufs: Lasting<Pinned<Buf>[]> = [options.declarationDir, options.outDir];
      const outputDirectory = bufs.find(item => item.length !== 0) ?? null;
      if (outputDirectory === null) return null;
      const rootDirectory = options.rootDir.length === 0 ? parentDirectory(referenced.configPath.bytes()) : options.rootDir.bytes();
      return [outputDirectory.clone(), Buf.of(rootDirectory)];
    };
    const buf = f(item);
    if (buf === null) continue;
    vec.push(buf);
  }
  return vec.moved();
}

function skipRootFiles(raw: Pinned<Raw>): void {
  "use inline";
  raw.files.become(new List(/* isSpecified */ true, /* isArray */ true, /* items */ null, /* verbatim */ null));
  raw.include.become(new List(/* isSpecified */ true, /* isArray */ true, /* items */ new Vec<Json>(), /* verbatim */ null));
}

function load(host: DynHost, session: Pinned<Session>, path: Bytes, rootFiles: RootFiles): Project {
  const errors = pinned(new Records<ConfigError>());
  const raw: Pinned<Raw> | null = parseConfig(host, session, path, errors) ?? (host.read(path) !== null ? Raw.default() : null);
  if (raw === null) throw new ThrownVecConfigError(errors);
  return projectForBuild(host, session, path, raw, errors, rootFiles);
}

function projectForBuild(
  host: DynHost,
  session: Pinned<Session>,
  path: Bytes,
  raw: Pinned<Raw>,
  errors: Pinned<Records<ConfigError>>,
  rootFiles: RootFiles,
): Project {
  const base = parentDirectory(path);
  const keepsTypeErrorsToItself = raw.compiler
    .all()
    .some(item => isText(item[0].bytes(), "noCheck") && item[1].kind === JsonKind.Bool && item[1].value);
  mergeCompilerOptions(raw.compiler, compileBuildOverrides(), []);
  excludeOutputDirectories(raw, base);
  raw.compiler.retain(([all]) => {
    return !OUTPUT_OPTIONS.some(other => isSame(other, all.bytes()));
  });
  raw.compiler.retain(option => !isRemovedAndMeansNothing(option));
  errors.retain(error => {
    if (error.code !== UNKNOWN_OPTION_CODE) return true;
    let holds: boolean;
    if (error.args.length > 0) {
      const all = error.args.room[0];
      holds = OUTPUT_OPTIONS.some(other => isSame(other, all.bytes()));
    } else {
      holds = false;
    }
    return !holds;
  });
  const baseUrl = takeBaseUrl(raw.compiler, base);
  const bufs = raw.compiler.all();
  let holds: boolean = false;
  for (const buf of bufs) {
    if (isText(buf[0].bytes(), "useDefineForClassFields")) {
      const x = buf[1];
      if (x.kind === JsonKind.Bool && !x.value) {
        holds = true;
        break;
      }
    }
  }
  switch (rootFiles) {
    case RootFiles.Listed:
      break;
    case RootFiles.Unlisted:
      raw.leavesRootFilesUnlisted = true;
      break;
    default:
      skipRootFiles(raw);
      break;
  }
  const project = pinned(projectFromRaw(host, session, path, base, raw, errors));
  project.options.importsNeedNoExtension = true;
  project.options.useDefineForClassFields = !holds;
  project.options.emitStandardClassFields = !holds;
  project.options.keepsTypeErrorsToItself = keepsTypeErrorsToItself;
  project.options.referencedOutputs.become(findOutputsOfReferencedProjects(host, project));
  if (baseUrl !== null) {
    project.options.pathsBaseDir.become(baseUrl.clone());
    project.options.baseUrl.become(baseUrl);
  }
  return project.moved();
}

export function defaultOptionsOfAotPackage(): Vec<[Pinned<Buf>, Json]> {
  const options: Lasting<[Bytes, Json][]> = [
    [letters("target"), { kind: JsonKind.String, value: Buf.ofText("esnext") }],
    [letters("module"), { kind: JsonKind.String, value: Buf.ofText("preserve") }],
    [letters("moduleResolution"), { kind: JsonKind.String, value: Buf.ofText("bundler") }],
    [letters("noEmit"), { kind: JsonKind.Bool, value: true }],
    [letters("allowImportingTsExtensions"), { kind: JsonKind.Bool, value: true }],
    [letters("skipLibCheck"), { kind: JsonKind.Bool, value: true }],
    [letters("strict"), { kind: JsonKind.Bool, value: true }],
  ];
  const all: Lasting<[Bytes, Json][]> = options.slice();
  const x = all[0];
  const x2 = pinned(Buf.of(x[0]));
  const json = x[1];
  const allX = all[1];
  const x3 = pinned(Buf.of(allX[0]));
  const allXJson = allX[1];
  const x4 = all[2];
  const x5 = pinned(Buf.of(x4[0]));
  const json2 = x4[1];
  const x6 = all[3];
  const x7 = pinned(Buf.of(x6[0]));
  const json3 = x6[1];
  const x8 = all[4];
  const x9 = pinned(Buf.of(x8[0]));
  const json4 = x8[1];
  const x10 = all[5];
  const x11 = pinned(Buf.of(x10[0]));
  const json5 = x10[1];
  const x12 = all[6];
  const x13 = pinned(Buf.of(x12[0]));
  const json6 = x12[1];
  return vecOf<[Pinned<Buf>, Json]>([
    [x2, json],
    [x3, allXJson],
    [x5, json2],
    [x7, json3],
    [x9, json4],
    [x11, json5],
    [x13, json6],
  ]);
}

export function findPackageWithCompilerOptions(host: DynHost, dir: Bytes): Pinned<Buf> | null {
  const iterator = pinned(ancestors(dir));
  for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
    const path = pinned(join(dir, letters("package.json")));
    const cow = host.isFile(path.bytes()) ? host.read(path.bytes()) : undefined;
    const text = cow !== undefined ? cow : null;
    const session = pinned(Session.new());
    let sessionLives = true;
    try {
      const file = text !== null ? TsConfigSourceFile.parse(host, session, text) : null;
      if (file !== null) {
        const root = file.root;
        if (root !== null && file.property(root, letters("compilerOptions"), letters("name")) !== null) return path;
      }
      if (endsWithText(dir, "/node_modules")) return null;
    } finally {
      if (sessionLives) session.drop();
    }
  }
  return null;
}

export function loadForAotPackage(host: DynHost, session: Pinned<Session>, manifestPath: Bytes): Project {
  const errors = pinned(new Records<ConfigError>());
  const stated = parseConfig(host, session, manifestPath, errors) ?? pinned(Raw.default());
  const compiler = pinned(defaultOptionsOfAotPackage());
  mergeCompilerOptions(compiler, stated.compiler.moved(), []);
  const raw = pinned(
    new Raw(
      compiler.moved(),
      /* explicitNullFields */ new Vec<Pinned<Buf>>(),
      /* files */ List.default(),
      /* include */ List.default(),
      /* exclude */ List.default(),
      /* references */ List.default(),
      /* hasExtends */ false,
      /* leavesRootFilesUnlisted */ false,
    ),
  );
  const project = pinned(projectForBuild(host, session, manifestPath, raw, errors, RootFiles.Skipped));
  const options = project.options;
  const typeRoots = pinned(options.effectiveTypeRoots());
  if (options.types === null && typeRoots.all().some(x => host.isFile(join(x.bytes(), letters("bun/package.json")).bytes())))
    options.types = vecOf<Pinned<Buf>>([Buf.ofText("bun")]);
  return project.moved();
}

function excludeOutputDirectories(raw: Pinned<Raw>, base: Bytes): void {
  if (raw.exclude.isArray) return;
  const all = raw.compiler.all();
  const directories = pinned(new Vec<Json>());
  for (const item of all) {
    if (!(isText(item[0].bytes(), "outDir") || isText(item[0].bytes(), "declarationDir"))) continue;
    const directory = jsonAsStr(item[1]);
    if (directory === null) continue;
    if (directory.length === 0) continue;
    const substituted = substituteIfTemplate(directory, base);
    let buf: Pinned<Buf>;
    if (substituted !== null) {
      const path = displayedPath(substituted.bytes());
      const pathBuf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      buf = pathBuf;
    } else {
      const path = displayedPath(directory);
      const pathBuf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
      buf = pathBuf;
    }
    directories.push({ kind: JsonKind.String, value: buf });
  }
  if (directories.length !== 0) raw.exclude.items = directories;
}

function takeBaseUrl(compiler: Pinned<Vec<[Pinned<Buf>, Json]>>, base: Bytes): Pinned<Buf> | null {
  const all = compiler.all();
  const index = positionFrom(0, all.length, i => isText(all[i][0].bytes(), "baseUrl"));
  if (index === null) return null;
  const written = jsonIntoString(compiler.remove(index)[1]);
  if (written === null) return null;
  const baseUrl = substituteIfTemplate(written.bytes(), base) ?? pinned(join(base, written.bytes()));
  const bufs = compiler.all();
  let paths: Aim<[Pinned<Buf>, Json]> | null = null;
  for (let i = 0; i < bufs.length; i++) {
    if (isText(bufs[i][0].bytes(), "paths")) {
      paths = oneOf(bufs, i);
      break;
    }
  }
  if (!(paths !== null && aimed<[Pinned<Buf>, Json]>(paths)[1].kind === JsonKind.Object)) return baseUrl;
  const patterns = getValueOfJson_2(aimed<[Pinned<Buf>, Json]>(paths)[1]);
  const patternsBufs = patterns.all();
  for (let i = 0; i < patternsBufs.length; i++) {
    const x = patternsBufs[i][1];
    if (x.kind !== JsonKind.Array) continue;
    const substitutions = x.value;
    const jsons = substitutions.all();
    for (let i2 = 0; i2 < jsons.length; i2++) {
      const json = jsons[i2];
      if (json.kind === JsonKind.String) {
        const text = json.value;
        if (!pathIsRelative(text.bytes()) && getRootLength(text.bytes()) === 0 && !startsWithConfigDirTemplate(text.bytes())) {
          const path = displayedPath(join(baseUrl.bytes(), text.bytes()).bytes());
          const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
          text.become(buf);
        }
      }
    }
  }
  return baseUrl;
}
