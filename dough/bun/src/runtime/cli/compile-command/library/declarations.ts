"use on demand";
import { Buf, concat, orderOfBytes, stripSuffixBytes } from "../../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../../rust/bytes.ts";
import { ThrownUsize } from "../../../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../../../rust/vec.ts";
import { letters } from "dough";
import { Loader } from "../../../../ast/loader.ts";
import { ContentHash } from "../../../../bun-core/fmt.ts";
import { OutputKind } from "../../../../bundler/index.ts";
import { BakeExtra, OutputFile, ValueKind } from "../../../../bundler/output-file.ts";
import { vecExprFlagsDefault } from "../../../../common/answers.ts";
import { cowDefault_739, cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import { climbsOut } from "../../../../paths/index.ts";
import { GenericPath } from "../../../../paths/path.ts";
import type { DeclarationFile } from "../../check-command/declarations.ts";
import { isTypedFile } from "./typed-files.ts";
import { nameImportedFiles } from "../../../../sema/driver/declaration-imports.ts";
import { sharedSortUnstable4 } from "../../../../sema/util.ts";

const DECLARATION_EXTENSIONS: Lasting<[Bytes, Bytes][]> = [
  [letters(".tsx"), letters(".d.ts")],
  [letters(".ts"), letters(".d.ts")],
  [letters(".mts"), letters(".d.mts")],
  [letters(".cts"), letters(".d.cts")],
  [letters(".jsx"), letters(".d.ts")],
  [letters(".js"), letters(".d.ts")],
  [letters(".mjs"), letters(".d.mts")],
  [letters(".cjs"), letters(".d.cts")],
];

class OutsideRootDirectory implements Value {
  constructor(
    readonly source: Pinned<Buf>,
    readonly rootDirectory: Pinned<Buf>,
  ) {}

  writeMessage(out: Pinned<Buf>): void {
    "use inline";
    const all = pinned(new Buf());
    const bytess: Lasting<Bytes[]> = [
      letters("cannot write a declaration file for "),
      this.source.bytes(),
      letters(" because it is outside the root directory "),
      this.rootDirectory.bytes(),
      letters(". Pass --root to change it"),
    ];
    for (const item of bytess) all.add(item);
    out.add(all.bytes());
  }
}

export function isDeclarationFile(file: Pinned<OutputFile>): boolean {
  "use inline";
  return file.outputKind === OutputKind.Asset && file.loader === Loader.Ts && !isTypedFile(file);
}

export function addDeclarationFiles(
  declarations: Pinned<Vec<DeclarationFile>>,
  rootDirectory: Bytes,
  isBundled: boolean,
  outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
): void {
  "use tool";
  // Without bundling, only the entry points are written.
  const hasJavascript = (source: Bytes): boolean => {
    return isBundled || outputFiles.all().some(x => isSame(cowDeref_U8s(x.srcPath), source));
  };
  const placed = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (const declaration of declarations.all()) {
    if (!hasJavascript(declaration.source.bytes())) continue;
    const path = declarationPath(rootDirectory, declaration.source.bytes());
    if (path === null) throw new ThrownOutsideRootDirectory(new OutsideRootDirectory(declaration.source, Buf.of(rootDirectory)));
    placed.push([path, declaration.text]);
  }
  const bufs = placed.all();
  const written = pinned(new Vec<Bytes>());
  written.reserve(bufs.length);
  for (const [path] of bufs) written.push(path.bytes());
  sharedSortUnstable4(written.all());
  const isWritten = (path: Bytes): boolean => !(searchBy(written.all(), x => orderOfBytes(x, path)) instanceof ThrownUsize);
  const placedBufs = placed.all();
  const added = pinned(new Vec<Pinned<OutputFile>>());
  added.reserve(placedBufs.length);
  for (const [path, text] of placedBufs) {
    added.push(declarationOutputFile(path.clone(), nameImportedFiles(path.bytes(), text.bytes(), isWritten)));
  }
  outputFiles.add(added.all());
  added.length = 0;
}

export function declarationPath(rootDirectory: Bytes, source: Bytes): Pinned<Buf> | null {
  const relative = pinned(GenericPath.relative(rootDirectory, source).intoPortable());
  if (climbsOut(relative.asSlice())) return null;
  let found: [Bytes, Bytes] | null = null;
  for (const item of DECLARATION_EXTENSIONS) {
    const f = ([from, to]: [Bytes, Bytes]): [Bytes, Bytes] | null => {
      const rest = stripSuffixBytes(relative.asSlice(), from);
      if (rest === null) return null;
      return [rest, to];
    };
    const f2 = f(item);
    if (f2 !== null) {
      found = f2;
      break;
    }
  }
  if (found === null) return null;
  const [stem, extension] = found;
  return concat(stem, extension);
}

function declarationOutputFile(path: Pinned<Buf>, text: Pinned<Buf>): Pinned<OutputFile> {
  return new OutputFile(
    Loader.Ts,
    Loader.Ts,
    /* srcPath */ cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault),
    { kind: ValueKind.Buffer, bytes: text.bytes() },
    /* size */ text.length,
    /* sizeWithoutSourcemap */ text.length,
    ContentHash.short(0n),
    /* isExecutable */ false,
    /* sourceMapIndex */ 0xffffffff,
    /* bytecodeIndex */ 0xffffffff,
    /* moduleInfoIndex */ 0xffffffff,
    OutputKind.Asset,
    path.bytes(),
    /* side */ null,
    /* entryPointIndex */ null,
    /* referencedCssChunks */ [],
    /* sourceIndex */ 0xffffffff,
    BakeExtra.default(),
    /* loadOrder */ 0xffffffff,
    /* loadsAtStartup */ false,
    /* prelinkedModuleIndex */ 0xffffffff,
    /* bytecodeEntryOffset */ 0,
  );
}

export class ThrownOutsideRootDirectory {
  constructor(readonly error: OutsideRootDirectory) {}
}
