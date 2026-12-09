"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, isSame, kept, startsWithText } from "../../../rust/bytes.ts";
import { orNull, orderOf, unfailing, unreachable } from "../../../rust/core.ts";
import { Vec, filled, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, u64 } from "dough";
import { CodesCode } from "../../aot/diagnostic-codes.ts";
import { SourceFile } from "../../aot/load/source-provider.ts";
import { bunAotLogDiagnostic } from "../../aot/interface/linked.ts";
import { type Log, ThrownMsg } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { Target, targetNamingPlaceholder } from "../../ast/target.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { readDatabaseWithLog } from "./database-log.ts";
import { relativePath, reportLongPath } from "./paths.ts";
import type { BuildContext } from "./services.ts";
import { ContentHasher, Side } from "../bundle-v2.ts";
import { OutputKind } from "../index.ts";
import { PATH_TEMPLATE_ASSET, PathTemplate, PlaceholderField } from "../options.ts";
import { BakeExtra, Options, type OptionsData, OptionsDataKind, OutputFile, valueAsSlice } from "../output-file.ts";
import { compileCForBundle } from "../parse-task.ts";
import { vecOutputFileDefault } from "../../common/answers.ts";
import { ThrownFailed } from "../../common/records.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { putsOffC } from "../../model/bundler/aot/assets.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { PathName, toNative, withoutLeadingDotSlash } from "../../paths/index.ts";
import { toPortableInPlace } from "../../paths/portable.ts";
import { FileSystem } from "../../resolver/index.ts";
import { fromNative } from "../../sema/driver/host.ts";
import { sharedSortBy } from "../../sema/util.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { stat } from "../../sys/index.ts";
import { GuardedBy } from "../../threading/guarded.ts";

export class EmbeddedFiles implements Value {
  constructor(readonly files: Pinned<GuardedBy<Pinned<Vec<Pinned<OutputFile>>>, never>>) {}

  static default(): EmbeddedFiles {
    return new EmbeddedFiles(GuardedBy.default_2(vecOutputFileDefault));
  }

  embedCompiledC(context: Pinned<BuildContext>, file: SourceFile, log: Log): [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>> | null] {
    if (putsOffC()) throw new ThrownFailed(true);
    const firstEntryPoint = context.firstEntryPoint;
    let role: u8;
    done: {
      if (firstEntryPoint !== null) {
        const [path, firstEntryPointRole] = firstEntryPoint;
        const f = (path: Bytes): [u64, u64] | null => {
          const stat2: Pinned<Stat> | null = orNull(() => stat(zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
          if (stat2 === null) return null;
          return [stat2.stDev, stat2.stIno];
        };
        const f2 = f(path.bytes());
        if (f2 !== null) {
          const f22 = (path: Bytes): [u64, u64] | null => {
            const stat2: Pinned<Stat> | null = orNull(() => stat(zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
            if (stat2 === null) return null;
            return [stat2.stDev, stat2.stIno];
          };
          const f222 = f22(file.path);
          if (f222 !== null && f222[0] === f2[0] && f222[1] === f2[1]) {
            role = firstEntryPointRole;
            break done;
          }
        }
      }
      role = ch("0");
    }
    const headers = pinned(new Vec<Pinned<Buf>>());
    let compiled2: [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>> | null] | ThrownMsg;
    try {
      compiled2 = compileCForBundle(context.options(), file.path, file.contents, role, headers);
    } catch (e) {
      if (!(e instanceof ThrownMsg)) throw e;
      compiled2 = e;
    }
    const listener = context.beforeRead;
    if (listener !== null) {
      for (const header of headers.all()) listener(fromNative(header.bytes()).bytes());
    }
    let bufs: [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>> | null];
    try {
      if (compiled2 instanceof ThrownMsg) throw compiled2;
      bufs = compiled2;
    } catch (e) {
      if (!(e instanceof ThrownMsg)) throw e;
      const error = e.error;
      log.errors = (log.errors + 1) >>> 0;
      log.addMsg(error);
      throw new ThrownFailed(true);
    }
    const [contents, functions] = bufs;
    // In place, the program finds the text where it has always been.
    const path = context.modulePrefix.length === 0 ? pinned(concat(file.path, letters(".o"))) : pinned(Buf.of(file.path));
    const compiled = new SourceFile(path.bytes(), contents.bytes(), file.loader);
    const [output, path2]: [Pinned<OutputFile>, Pinned<Buf>] = createEmbeddedFile(context, compiled, log);
    output.srcPath = { kind: CowKind.Owned, value: pinned(Buf.of(file.path)) } as Cow<Bytes, Pinned<Buf>>;
    {
      using made = this.files.lock();
      made.unsynchronizedValue.push(output);
    }
    return [path2, functions];
  }

  embedFile(context: Pinned<BuildContext>, file: SourceFile, log: Log): Buf {
    const [output, path]: [Pinned<OutputFile>, Pinned<Buf>] = createEmbeddedFile(context, file, log);
    {
      using made = this.files.lock();
      made.unsynchronizedValue.push(output);
    }
    return path.moved();
  }

  setContents(context: Pinned<BuildContext>, file: SourceFile, log: Log): void {
    const output = createEmbeddedFile(context, file, log)[0];
    using files = this.files.lock();
    const all = files.unsynchronizedValue.all();
    const embedded =
      all.find(
        item => item.loader === file.loader && isSame(cowDeref_U8s(item.srcPath), file.path) && valueAsSlice(item.value).length === 0,
      ) ?? null;
    if (embedded !== null) embedded.become(output);
    else files.unsynchronizedValue.push(output);
  }

  embedPageOutputs(files: Pinned<Vec<Pinned<OutputFile>>>): void {
    using embedded = this.files.lock();
    const embeddedLength = embedded.unsynchronizedValue.length;
    for (const file of files.all()) {
      if (file.sourceMapIndex !== 0xffffffff) file.sourceMapIndex = (file.sourceMapIndex + embeddedLength) >>> 0;
    }
    embedded.unsynchronizedValue.add(files.all());
    files.length = 0;
  }

  checkNames(log: Log): void {
    using files = this.files.lock();
    const order = pinned(computeNameOrder(files.unsynchronizedValue.all()));
    const finalIndices = pinned(vecOf(filled<u32>(files.unsynchronizedValue.length, 0xffffffff)));
    const retained = pinned(retainDistinctNames(files.unsynchronizedValue.all(), order.all(), finalIndices.all(), log));
    const x = pinned(files.unsynchronizedValue.taken());
    files.unsynchronizedValue.become(finishRetainedFiles(x, retained.all(), finalIndices.all()));
  }

  intoOutputFiles(): Vec<Pinned<OutputFile>> {
    "use inline";
    return this.files.getMut().taken().moved();
  }
}

export function assetPathsIgnoreContents(context: Pinned<BuildContext>): boolean {
  const options = context.options();
  const template = pinned(PathTemplate.from(PATH_TEMPLATE_ASSET));
  if (options.assetNaming.length !== 0) template.data = kept(options.assetNaming);
  return context.modulePrefix.length === 0 || !template.needs(PlaceholderField.Hash);
}

function createEmbeddedFile(context: Pinned<BuildContext>, file: SourceFile, log: Log): [Pinned<OutputFile>, Pinned<Buf>] {
  const withLog = readDatabaseWithLog(file.path, file.contents);
  const file2 = new SourceFile(file.path, withLog !== null ? withLog.bytes() : file.contents, file.loader);
  const contentHash = ContentHasher.run(file2.contents);
  const template = createEmbeddedTemplate(context, file2, contentHash);
  if (template === null) {
    reportLongPath(log, "embedded file", file2.path);
    throw new ThrownFailed(true);
  }
  // An executable that runs in place has no folder of its own. What it embeds keeps the path of its source, as what `--asset` gives it does.
  const runsInPlace = context.modulePrefix.length === 0;
  const destPath = runsInPlace ? pinned(posixPath(file2.path)) : pinned(nameUnderRoot(context, file2, template));
  let path: Pinned<Buf>;
  if (runsInPlace) {
    const native = toNative(file2.path);
    const buf: Pinned<Buf> = native.kind === CowKind.Borrowed ? Buf.of(native.value) : native.value;
    path = buf;
  } else {
    path = embeddedPath(context.modulePrefix, destPath.bytes());
  }
  const data: OptionsData = { kind: OptionsDataKind.Buffer, data: kept(file2.contents) };
  const size = file2.contents.length;
  const inputPath = kept(file2.path);
  const loader = file2.loader;
  const hash = template.contentHash(contentHash);
  const output = pinned(
    OutputFile.init(
      new Options(
        loader,
        Loader.File,
        hash,
        /* sourceMapIndex */ null,
        /* bytecodeIndex */ null,
        /* moduleInfoIndex */ null,
        /* outputPath */ destPath.bytes(),
        /* sourceIndex */ 0xffffffff,
        size,
        inputPath,
        /* displaySize */ 0,
        OutputKind.Asset,
        /* isExecutable */ false,
        data,
        Side.Client,
        /* entryPointIndex */ null,
        /* referencedCssChunks */ [],
        BakeExtra.default(),
      ),
    ),
  );
  return [output, path];
}

function embeddedPath(modulePrefix: Bytes, destPath: Bytes): Buf {
  return concat(modulePrefix, withoutLeadingDotSlash(destPath));
}

function createEmbeddedTemplate(context: Pinned<BuildContext>, file: SourceFile, contentHash: u64): Pinned<PathTemplate> | null {
  const options = context.options();
  const template = pinned(PathTemplate.from(PATH_TEMPLATE_ASSET));
  if (options.assetNaming.length !== 0) template.data = kept(options.assetNaming);
  const workingDirectory = FileSystem.get().topLevelDir();
  const relative = relativePath(workingDirectory, options.rootDir, file.path);
  if (relative === null) return null;
  const pathname = PathName.init(relative.bytes());
  template.placeholder.name = kept(pathname.base);
  template.placeholder.dir = kept(pathname.dir);
  template.placeholder.ext = kept(stripPrefix(pathname.ext, ".") ?? pathname.ext);
  template.placeholder.replaceBackslashes();
  if (template.needs(PlaceholderField.Hash)) template.placeholder.hash = template.contentHash(contentHash);
  if (template.needs(PlaceholderField.Target)) template.placeholder.target = kept(targetNamingPlaceholder(Target.Bun));
  return template;
}

/** A native addon may load libraries by a path relative to itself, so it keeps its path from the root directory. */
function nameUnderRoot(context: Pinned<BuildContext>, file: SourceFile, template: Pinned<PathTemplate>): Buf {
  let kept: Pinned<Buf> | null;
  if (file.loader === Loader.Napi) {
    const f = (): Pinned<Buf> | null => {
      const workingDirectory = FileSystem.get().topLevelDir();
      const relative = relativePath(workingDirectory, context.options().rootDir, file.path);
      if (relative === null) return null;
      return !startsWithText(relative.bytes(), "..") ? posixPath(relative.bytes()) : null;
    };
    kept = f();
  } else {
    kept = null;
  }
  return kept !== null ? kept.moved() : printEmbeddedName(template);
}

function posixPath(path: Bytes): Buf {
  "use inline";
  const path2 = pinned(Buf.of(path));
  toPortableInPlace(path2.bytes());
  return path2.moved();
}

function printEmbeddedName(template: Pinned<PathTemplate>): Buf {
  const name = pinned(new Buf());
  unfailing(() => template.print(name, false), ThrownErrorError);
  toPortableInPlace(name.bytes());
  return name.moved();
}

function computeNameOrder(files: Lasting<Pinned<OutputFile>[]>): Vec<u32> {
  const end = files.length;
  const order = pinned(new Vec<u32>());
  order.reserve(end);
  for (let item = 0; item < end; item++) order.push(item);
  sharedSortBy<u32>(order.all(), (given, given2) => {
    const left = files[given];
    const right = files[given2];
    const order2 = orderOfBytes(left.destPath, right.destPath);
    if (order2 !== 0) return order2;
    const nameOrder = sameNameOrder(left);
    const rightSameNameOrder = sameNameOrder(right);
    const x = nameOrder[0];
    const rightSameNameOrderX = rightSameNameOrder[0];
    const nameOrderX = nameOrder[1];
    const x2 = rightSameNameOrder[1];
    return bitOf(x) - bitOf(rightSameNameOrderX) || orderOf(nameOrderX, x2) || orderOfBytes(nameOrder[2], rightSameNameOrder[2]);
  });
  return order.moved();
}

function sameNameOrder(file: Pinned<OutputFile>): [boolean, u8, Bytes] {
  const loader = file.loader;
  return [!isRuntimeRequireLoader(loader), loader, cowDeref_U8s(file.srcPath)];
}

function isRuntimeRequireLoader(loader: Loader): boolean {
  "use inline";
  if (loader === Loader.Napi || loader === Loader.C || loader === Loader.Sqlite || loader === Loader.SqliteEmbedded) return true;
  return false;
}

function retainDistinctNames(
  files: Lasting<Pinned<OutputFile>[]>,
  order: Lasting<u32[]>,
  finalIndices: Lasting<u32[]>,
  log: Log,
): Vec<u32> {
  const retained = pinned(roomy<u32>(order.length));
  let hasCollision: boolean = false;
  for (const index of order) {
    const file = files[index];
    const last = retained.length > 0 ? files[retained.room[retained.length - 1]] : null;
    const sameName = last !== null && isSame(last.destPath, file.destPath) ? last : null;
    if (sameName !== null) {
      // A build that loads a file more than once embeds it more than once. It is still one file, and a copy whose contents are read later is empty.
      if (isSame(cowDeref_U8s(sameName.srcPath), cowDeref_U8s(file.srcPath))) {
        if (valueAsSlice(sameName.value).length === 0) {
          const last = retained.length - 1;
          if (retained.length === 0) unreachable();
          retained.room[last] = index;
        }
      } else if (!isSame(valueAsSlice(sameName.value), valueAsSlice(file.value))) {
        hasCollision = true;
        bunAotLogDiagnostic(log, CodesCode.EmbeddedFileNameCollision, [
          file.destPath,
          cowDeref_U8s(sameName.srcPath),
          cowDeref_U8s(file.srcPath),
        ]);
      }
      finalIndices[index] = retained.length - 1;
      continue;
    }
    finalIndices[index] = retained.length;
    retained.push(index);
  }
  if (hasCollision) throw new ThrownFailed(true);
  return retained.moved();
}

function finishRetainedFiles(
  files: Pinned<Vec<Pinned<OutputFile>>>,
  retained: Lasting<u32[]>,
  finalIndices: Lasting<u32[]>,
): Vec<Pinned<OutputFile>> {
  const all = files.all();
  const files2 = pinned(new Vec<Pinned<OutputFile> | null>());
  files2.reserve(all.length);
  for (const item of all) files2.push(item);
  const vec = pinned(new Vec<Pinned<OutputFile>>());
  vec.reserve(retained.length);
  for (const item of retained) {
    const old = files2.room[item];
    files2.room[item] = null;
    const file = old!;
    if (file.sourceMapIndex !== 0xffffffff) file.sourceMapIndex = finalIndices[file.sourceMapIndex];
    file.bytecodeIndex = 0xffffffff;
    file.moduleInfoIndex = 0xffffffff;
    file.prelinkedModuleIndex = 0xffffffff;
    file.loadOrder = 0xffffffff;
    file.loadsAtStartup = false;
    file.bytecodeEntryOffset = 0;
    vec.push(file);
  }
  return vec.moved();
}
