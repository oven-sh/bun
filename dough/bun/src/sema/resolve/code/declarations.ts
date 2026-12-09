"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes, stripSuffixBytes } from "../../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { immutableLastIndexOfChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { reverseUsizeCmp } from "../../../common/answers.ts";
import { type Resolver, isDeclarationFileName, parentDirectory } from "../../resolve.ts";
import { type ExportsEntry, ExportsEntryKind, exportsEntryTargets, resolverNearestCodeManifest } from "./manifest.ts";
import { sharedSortByKey } from "../../util.ts";

const DECLARATION_EXTENSIONS_TABLE: Lasting<Bytes[]> = [letters(".d.mts"), letters(".d.ts")];

const DECLARATION_EXTENSIONS_D_CTS_ETC: Lasting<Bytes[]> = [letters(".d.cts"), letters(".d.ts")];

const DECLARATION_EXTENSIONS: [[Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>]] = [
  [letters(".js"), [letters(".d.ts")]],
  [letters(".mjs"), DECLARATION_EXTENSIONS_TABLE],
  [letters(".cjs"), DECLARATION_EXTENSIONS_D_CTS_ETC],
];

class DeclarationFolder implements Value {
  constructor(
    readonly code: Bytes,
    readonly declarations: Bytes,
  ) {}
}

export function resolverDeclarationFileOf(self: Pinned<Resolver>, path: Bytes): Bytes | null {
  let found: [Bytes, Lasting<Bytes[]>] | null = null;
  for (const item of [DECLARATION_EXTENSIONS[0], DECLARATION_EXTENSIONS[1], DECLARATION_EXTENSIONS[2]] as const) {
    const f = ([code, declarations]: [Bytes, Lasting<Bytes[]>]): [Bytes, Lasting<Bytes[]>] | null => {
      const rest = stripSuffixBytes(path, code);
      if (rest === null) return null;
      return [rest, declarations];
    };
    const bytess = f(item);
    if (bytess !== null) {
      found = bytess;
      break;
    }
  }
  if (found === null) return null;
  const [stem, extensions] = found;
  let left = extensions;
  let buf: Pinned<Buf> | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const stemConcat = pinned(concat(stem, left2[0]));
    if (self.isFile(stemConcat.bytes())) {
      buf = stemConcat;
      break;
    }
  }
  const buf2 = buf;
  let buf3: Pinned<Buf> | null;
  if (buf2 !== null) {
    buf3 = buf2;
  } else {
    const f = (): Pinned<Buf> | null => {
      const manifest = resolverNearestCodeManifest(self, parentDirectory(path));
      if (manifest === null) return null;
      const relative2 = stripPrefixBytes(stem, manifest.directory);
      if (relative2 === null) return null;
      const relative = pinned(concat(letters("."), relative2));
      const exports = manifest.exports;
      if (exports === null) return null;
      const folders = pinned(findDeclarationFolders(exports));
      sharedSortByKey(folders.all(), folder => folder.code.length, reverseUsizeCmp);
      const declarationFolders = folders.all();
      let buf: Pinned<Buf> | null = null;
      for (const declarationFolder of declarationFolders) {
        const f = (folder: DeclarationFolder): Pinned<Buf> | null => {
          const rest = stripPrefixBytes(relative.bytes(), folder.code);
          if (rest === null) return null;
          const buffer = pinned(concat(folder.declarations, rest));
          const declared = cut(buffer.room, 1, buffer.length);
          const stem = concat(manifest.directory, declared).bytes();
          let left = extensions;
          let buf: Pinned<Buf> | null = null;
          for (;;) {
            const left2 = left;
            if (left2.length === 0) break;
            left = subarray(left2, 1);
            const stemConcat = pinned(concat(stem, left2[0]));
            if (self.isFile(stemConcat.bytes())) {
              buf = stemConcat;
              break;
            }
          }
          return buf;
        };
        const declarationFolderF = f(declarationFolder);
        if (declarationFolderF !== null) {
          buf = declarationFolderF;
          break;
        }
      }
      return buf;
    };
    buf3 = f();
  }
  if (buf3 === null) return null;
  return self.keep(buf3.bytes());
}

function findDeclarationFolders(exports: ExportsEntry): Vec<DeclarationFolder> {
  const root = exports.kind === ExportsEntryKind.Map ? (exports.value.entries.find(item => isText(item[0], ".")) ?? null) : null;
  const root2 = root !== null ? root[1] : exports;
  const targets = pinned(exportsEntryTargets(root2));
  const declaration = targets.all().find(item => isDeclarationFileName(item)) ?? null;
  if (declaration === null) return new Vec<DeclarationFolder>();
  const parts = splitFileName(declaration);
  if (parts === null) return new Vec<DeclarationFolder>();
  const [declarations, declaredName] = parts;
  const bytess = targets.all();
  const vec = pinned(new Vec<DeclarationFolder>());
  for (const item of bytess) {
    if (isDeclarationFileName(item)) continue;
    const parts = splitFileName(item);
    if (parts === null) continue;
    if (!(isSame(parts[1], declaredName) && !isSame(parts[0], declarations))) continue;
    vec.push(new DeclarationFolder(parts[0], declarations));
  }
  return vec.moved();
}

function splitFileName(path: Bytes): [Bytes, Bytes] | null {
  const slash = immutableLastIndexOfChar(path, ch("/"));
  if (slash === null) return null;
  const at = slash + 1;
  const folder = cut(path, 0, at);
  const name = cut(path, at);
  const dot = indexOfCharUsize(name, ch("."));
  if (dot === null) return null;
  return [folder, cut(name, 0, dot)];
}
