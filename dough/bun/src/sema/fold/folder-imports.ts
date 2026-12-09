"use on demand";
"use among threads";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap, entryOrInsertWith } from "../../model/std/collections/hash/map.ts";
import { ATOM_NONE, KNOWN_default, type SemaAtom, atomIsSome } from "../atom.ts";
import { DeclKind, type SymbolId } from "../bind/index.ts";
import { BindingKind } from "../bind/runtime.ts";
import type { Constant } from "../fold.ts";
import { valueFrom } from "./evaluate.ts";
import { Effects, FOLDED_UNKNOWN, Folded } from "./folder.ts";
import { hasStaticLookup, isAssignmentTarget, isDeleteOperand } from "./folder-names.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { type ExprId, type ImportId, type ImportedConstant, ImportedName, OfImportedName } from "../hir.ts";
import { fileInSkipTypeAssertions } from "../hir/expr-flags.ts";

const MAX_SCANNED_CONSTANTS: usize = 16;

export class ImportedNames implements Value {
  constructor(
    readonly askedFor: Inline<Pinned<Vec<ImportedName>>>,
    readonly answers: Inline<Pinned<HashMap<ImportedName, Constant | null, typeof OfImportedName>>>,
    public given: Pinned<HashMap<ImportedName, Constant, typeof OfImportedName>> | null,
    readonly holders: Inline<Pinned<Vec<ImportedName>>>,
    readonly holderNumbers: Inline<Pinned<Vec<u32>>>,
  ) {}

  static default(): ImportedNames {
    "use inline";
    return new ImportedNames(
      /* askedFor */ new Vec<ImportedName>(),
      /* answers */ HashMap.default2(OfImportedName),
      /* given */ null,
      /* holders */ new Vec<ImportedName>(),
      /* holderNumbers */ new Vec<u32>(),
    );
  }

  noteHolder(this: Pinned<ImportedNames>, holder: ExprId, name: ImportedName, exprCount: usize): void {
    "use inline";
    if (this.holderNumbers.length === 0) this.holderNumbers.become(vecOf(filled(exprCount, 0)));
    this.holders.push(name);
    this.holderNumbers.room[holder] = this.holders.length;
  }

  findHolder(this: Pinned<ImportedNames>, holder: ExprId): ImportedName | null {
    "use inline";
    if (holder >= this.holderNumbers.length) return null;
    const number = this.holderNumbers.room[holder];
    if (number < 1) return null;
    return this.holders.room[number - 1];
  }
}

function findImportedName(self: Pinned<Folder>, symbol: SymbolId): ImportedName | null {
  if (self.bound.bindingKind(symbol) !== BindingKind.Import) return null;
  const hir = self.hir;
  const all = self.bound.symbol(symbol).decls;
  let found: [u32, u32] | null = null;
  for (const item of all) {
    let importId: [ImportId, SemaAtom] | null;
    switch (item.kind) {
      case DeclKind.ImportSpec: {
        const spec = item.value;
        importId = !hir.importSpecs[spec].typeOnly ? [hir.importSpecs[spec].import_, hir.importSpecs[spec].imported] : null;
        break;
      }
      case DeclKind.ImportDefault: {
        const import_ = item.value;
        importId = [import_, KNOWN_default];
        break;
      }
      case DeclKind.ImportNamespace: {
        const import_ = item.value;
        importId = [import_, ATOM_NONE];
        break;
      }
      default:
        importId = null;
    }
    if (importId !== null) {
      found = importId;
      break;
    }
  }
  if (found === null) return null;
  const [import_, export_] = found;
  const isEvaluatedFirst = !hir.imports[import_].typeOnly && !hir.imports[import_].isDeferred;
  return isEvaluatedFirst ? new ImportedName(import_, export_, ATOM_NONE) : null;
}

function foldImportedName(self: Pinned<Folder>, read: ExprId, name: ImportedName): Folded {
  const { hir, importedNames: names } = self;
  const entry = names.answers.entry(name);
  let one: One<Constant | null>;
  if (entry.kind === EntryKind.Occupied) {
    const it = entry.value;
    const at = it.at;
    one = oneOf(it.rows.values.room, at);
  } else {
    const it = entry.value;
    const f = (): Constant | null => {
      names.askedFor.push(name);
      const given = hir.importedConstants;
      if ((given !== null ? given.all() : []).length <= MAX_SCANNED_CONSTANTS) {
        const all: Lasting<ImportedConstant[]> = given !== null ? given.all() : [];
        const result: ImportedConstant | null = all.find(item => item.name.equals(name)) ?? null;
        if (result === null) return null;
        return result.value;
      }
      if (names.given === null) {
        const byName = pinned(HashMap.default2<ImportedName, Constant, typeof OfImportedName>(OfImportedName));
        const all: Lasting<ImportedConstant[]> = given !== null ? given.all() : [];
        for (const constant of all) {
          const default_ = constant.value;
          entryOrInsertWith<ImportedName, Constant>(byName.entry(constant.name), () => default_);
        }
        names.given = byName;
      }
      const byName = names.given;
      return byName.get(name);
    };
    const at = it.rows.add(it.hash, it.key, f());
    one = oneOf(it.rows.values.room, at);
  }
  const answer = one[0];
  if (answer === null) return FOLDED_UNKNOWN;
  self.markFoldedByBuildAlone(read);
  return Folded.new(valueFrom(answer), Effects.DeadZoneCheck);
}

export function foldImportRead(self: Pinned<Folder>, ident: ExprId, symbol: SymbolId): Folded | null {
  const name = findImportedName(self, symbol);
  if (name === null) return null;
  if (!self.bound.isEvaluatedIdent(ident) || !hasStaticLookup(self, ident)) return null;
  const exprCount = self.hir.exprs.length;
  self.importedNames.noteHolder(ident, name, exprCount);
  const isRead = atomIsSome(name.export_) && !isAssignmentTarget(self, ident);
  return isRead ? foldImportedName(self, ident, name) : null;
}

export function foldImportedMember(self: Pinned<Folder>, access: ExprId, object: ExprId, member: SemaAtom): Folded | null {
  if (self.importedNames.holders.length === 0) return null;
  const object2 = fileInSkipTypeAssertions(self.hir, object);
  const holder = self.importedNames.findHolder(object2);
  if (holder === null) return null;
  const isRead = !isAssignmentTarget(self, access) && !isDeleteOperand(self, access);
  return isRead ? foldImportedName(self, access, new ImportedName(holder.import_, holder.export_, member)) : null;
}
