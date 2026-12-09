"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { type SemaAtom, export_equals } from "../atom.ts";
import { DeclKind, type SymbolId } from "../bind/index.ts";
import { type ExprId, ExprKindTag, PropKeyKind, PropKind, propIdFrom } from "../hir.ts";
import { fileInRuntimePropertyKey } from "../hir/runtime-syntax.ts";
import type { ScanInputs } from "../import-sites.ts";
import { followInitializedBindings } from "./call-sites.ts";
import { type TextsOfFile, findValueOfExport } from "./changed-files.ts";
import { mayLeadToOwnFolder } from "./named-paths.ts";

const DEEPEST_OBJECT: usize = 4;

export class ExportedPath implements Value {
  constructor(
    readonly members: SemaAtom,
    readonly path: SemaAtom,
  ) {}
}

export function collectExportedPaths(inputs: Pinned<ScanInputs>, texts: Pinned<TextsOfFile>, found: Pinned<Vec<ExportedPath>>): void {
  const { hir, bound, atoms } = inputs;
  const all = bound.table(bound.symbol(bound.fileSymbol).exports);
  for (const [export_, symbol] of all) {
    const value = findValueOfExport(hir, bound, symbol) ?? findModuleExportsValue(inputs, symbol);
    if (value === null) continue;
    const members = export_ === export_equals ? pinned(new Buf()) : pinned(Buf.of(atoms.bytes(export_)));
    collectPathsIn(inputs, texts, value, members.bytes(), DEEPEST_OBJECT, found);
  }
}

function findModuleExportsValue(inputs: Pinned<ScanInputs>, export_: SymbolId): ExprId | null {
  const hir = inputs.hir;
  const all = inputs.bound.symbol(export_).decls;
  let found: u32 | null = null;
  for (const item of all) {
    let exprId: ExprId | null;
    if (item.kind === DeclKind.ModuleExports) {
      const assignment = item.value;
      const kind = hir.exprs[assignment].kind;
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) exprId = kind.value;
      else exprId = null;
    } else {
      exprId = null;
    }
    if (exprId !== null) {
      found = exprId;
      break;
    }
  }
  return found;
}

function collectPathsIn(
  inputs: Pinned<ScanInputs>,
  texts: Pinned<TextsOfFile>,
  value: ExprId,
  members: Bytes,
  stepsLeft: usize,
  found: Pinned<Vec<ExportedPath>>,
): void {
  const { hir, bound, atoms } = inputs;
  const written = followInitializedBindings(hir, bound, value, value);
  const kind = hir.exprs[written].kind;
  if (kind.kind !== ExprKindTag.Object) {
    if (mayLeadToOwnFolder(inputs, value)) {
      const paths = pinned(texts.findModuleRelativeReads(value)).paths;
      const atomsMembers = atoms.intern(members);
      for (const path of paths.all()) found.push(new ExportedPath(atomsMembers, path));
    }
    return;
  }
  const properties = kind.value;
  if (stepsLeft < 1) return;
  const stepsLeft2 = stepsLeft - 1;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const id = propIdFrom(i);
    const kind = hir.props[id].kind;
    const propertyKey = fileInRuntimePropertyKey(hir, id);
    if ((kind === PropKind.Init || kind === PropKind.Shorthand) && propertyKey.kind === PropKeyKind.Name) {
      const name = propertyKey.value;
      const members2 = pinned(writeMembers(members, atoms.bytes(name)));
      collectPathsIn(inputs, texts, hir.props[id].value, members2.bytes(), stepsLeft2, found);
    }
  }
}

function writeMembers(members: Bytes, name: Bytes): Buf {
  "use inline";
  if (members.length === 0) return Buf.of(name);
  return concat(members, letters("\u0000"), name);
}
