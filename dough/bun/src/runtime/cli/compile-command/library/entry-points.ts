"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import { type Bytes, endsWith, isSame, kept } from "../../../../../rust/bytes.ts";
import { Ref, caught } from "../../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../../rust/vec.ts";
import { letters } from "dough";
import { type ArrayIterator, type Expr, arrayIteratorNext } from "../../../../ast/expr.ts";
import { containsChar } from "../../../../bun-core/string/immutable.ts";
import { fdCwd } from "../../../../bun-core/util.ts";
import { cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import { GenericPath } from "../../../../paths/path.ts";
import { fromPortable } from "../../../../paths/portable.ts";
import type { Outdir } from "../library.ts";
import { ThrownSysErrorError } from "../../../../sys/error.ts";
import { ExistsAtType, convertedSpelling, existsAtType } from "../../../../sys/index.ts";

const TYPESCRIPT_EXTENSIONS: [Bytes, Bytes, Bytes] = [letters(".ts"), letters(".tsx"), letters(".mts")];
const IS_TYPESCRIPT_TABLE: Lasting<Bytes[]> = [TYPESCRIPT_EXTENSIONS[0], TYPESCRIPT_EXTENSIONS[1], TYPESCRIPT_EXTENSIONS[2]];
const DECLARATION_EXTENSIONS: [Bytes, Bytes] = [letters(".d.ts"), letters(".d.mts")];
const IS_TYPESCRIPT_TABLE_2: Lasting<Bytes[]> = [DECLARATION_EXTENSIONS[0], DECLARATION_EXTENSIONS[1]];

const TYPESCRIPT_INDEX_FILES: Lasting<Bytes[]> = [
  letters("index.ts"),
  letters("index.tsx"),
  letters("index.mts"),
  letters("src/index.ts"),
  letters("src/index.tsx"),
  letters("src/index.mts"),
];

const JAVASCRIPT_INDEX_FILES: [Bytes, Bytes, Bytes, Bytes] = [
  letters("index.js"),
  letters("index.mjs"),
  letters("src/index.js"),
  letters("src/index.mjs"),
];

export function findEntryPoints(directory: Bytes, packageJson: Expr | null, outdir: Outdir): Vec<Bytes> {
  const findSource = (written: Bytes): Bytes | null => {
    const file = findFile(directory, written);
    return file !== null && !outdir.isOnTheWayTo(file) ? file : null;
  };
  const targets = pinned(new Vec<Pinned<Buf>>());
  const exports = packageJson !== null ? packageJson.get(letters("exports")) : null;
  if (exports !== null) collectExportTargets(exports, targets);
  const exported = pinned(new Vec<Bytes>());
  for (const target of targets.all()) {
    if (!isTypescript(target.bytes())) continue;
    const path = findSource(target.bytes());
    if (path !== null && !exported.all().some(other => isSame(other, path))) exported.push(path);
  }
  if (exported.length !== 0) return exported.moved();
  const stringMember = (name: Bytes): Pinned<Buf> | null => {
    if (packageJson === null) return null;
    const expr = packageJson.get(name);
    if (expr === null) return null;
    const utf8StringLiteral = expr.asUtf8StringLiteral();
    if (utf8StringLiteral === null) return null;
    return Buf.of(utf8StringLiteral);
  };
  const named2 = pinned(new Vec<Pinned<Buf>>());
  for (const item of [letters("module"), letters("main")] as const) {
    const member = stringMember(item);
    if (member === null) continue;
    named2.push(member);
  }
  const named = (): Lasting<Bytes[]> => {
    const bufs = named2.all();
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(bufs.length);
    for (const buf of bufs) vec.push(buf.bytes());
    return vec.all();
  };
  const left = named();
  const left2 = named();
  const bytess: Lasting<Bytes[]> = [
    JAVASCRIPT_INDEX_FILES[0],
    JAVASCRIPT_INDEX_FILES[1],
    JAVASCRIPT_INDEX_FILES[2],
    JAVASCRIPT_INDEX_FILES[3],
  ];
  let found: Bytes | null = null;
  outer: {
    for (const item of left) {
      if (!isTypescript(item)) continue;
      const source = findSource(item);
      if (source !== null) {
        found = source;
        break outer;
      }
    }
    for (const item of TYPESCRIPT_INDEX_FILES) {
      const source = findSource(item);
      if (source !== null) {
        found = source;
        break outer;
      }
    }
    for (const item of left2) {
      if (isTypescript(item)) continue;
      const source = findSource(item);
      if (source !== null) {
        found = source;
        break outer;
      }
    }
    for (const item of [
      JAVASCRIPT_INDEX_FILES[0],
      JAVASCRIPT_INDEX_FILES[1],
      JAVASCRIPT_INDEX_FILES[2],
      JAVASCRIPT_INDEX_FILES[3],
    ] as const) {
      const source = findSource(item);
      if (source !== null) {
        found = source;
        break outer;
      }
    }
  }
  const bytess2: Lasting<Bytes[]> = found !== null ? [found] : [];
  return vecOf<Bytes>(bytess2);
}

function collectExportTargets(exports: Expr, targets: Pinned<Vec<Pinned<Buf>>>): void {
  const target = exports.asUtf8StringLiteral();
  if (target !== null) {
    targets.push(Buf.of(target));
    return;
  }
  const fallbacks = exports.asArray();
  if (fallbacks !== null) {
    let fallbacks2 = fallbacks;
    for (;;) {
      const ref = new Ref<ArrayIterator>(fallbacks2);
      const fallback = arrayIteratorNext(ref);
      fallbacks2 = ref.value;
      if (fallback === null) break;
      collectExportTargets(fallback, targets);
    }
    return;
  }
  exports.forEachProperty((given, given2, inner) => {
    collectExportTargets(inner, targets);
  });
}

function isTypescript(path: Bytes): boolean {
  "use inline";
  const hasOneOf = (extensions: Lasting<Bytes[]>): boolean => extensions.some(x => endsWith(path, x));
  return hasOneOf(IS_TYPESCRIPT_TABLE) && !hasOneOf(IS_TYPESCRIPT_TABLE_2);
}

function findFile(directory: Bytes, written: Bytes): Bytes | null {
  const written2 = convertedSpelling(written, fromPortable);
  const absolutePath = pinned(GenericPath.resolve([directory, cowDeref_U8s(written2)]));
  absolutePath.copyTrailingSepFrom(cowDeref_U8s(written2));
  if (containsChar(absolutePath.asSlice(), 0)) return null;
  const result = caught(() => existsAtType(fdCwd(), absolutePath.asSlice()), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError) && result === ExistsAtType.File) return kept(absolutePath.asSlice());
  return null;
}
