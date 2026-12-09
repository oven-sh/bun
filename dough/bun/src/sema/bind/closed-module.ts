"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { sortByU32 } from "../../model/sort-by-number.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ATOM_NONE, OfU32, type SemaAtom, atomIsSome } from "../atom.ts";
import { FileKind, ImportEqualsTargetKind, type Module, ModuleNameKind, StmtKindTag, specifierKindIsDynamic, stmtIdFrom } from "../hir.ts";
import type { FileInInArena } from "../node.ts";

export function specifiersOfClosedModule(file: Pinned<FileInInArena>): Pinned<Vec<SemaAtom>> | null {
  const kind = file.kind;
  const isTypescript = (kind === FileKind.Ts || kind === FileKind.Tsx) && !file.isJs;
  let holds: boolean = !isTypescript || !file.hasModuleSyntax;
  if (!holds) {
    const list = file.modules;
    const all: Lasting<Module[]> = list !== null ? list.all() : [];
    holds = !all.every(x => {
      return x.name.kind === ModuleNameKind.Ident;
    });
  }
  if (holds) return null;
  const specifiers = pinned(new Vec<u32>());
  let statementCount: usize = 0;
  const range = file.body.range();
  const all = file.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = file.stmts[statement].kind;
    let specifier: SemaAtom;
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import_ = kind.value;
        specifier = file.imports[import_].spec;
        break;
      }
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const list = file.importEquals;
        const importEqualsTarget = (list !== null ? list.all() : [])[import_].target;
        if (importEqualsTarget.kind === ImportEqualsTargetKind.Require) specifier = importEqualsTarget.value;
        else specifier = ATOM_NONE;
        break;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        specifier = file.exports[export_].spec;
        break;
      }
      default:
        continue;
    }
    statementCount++;
    if (atomIsSome(specifier)) specifiers.push(specifier);
  }
  const stmts = file.stmts;
  let sum: usize = 0;
  let found: boolean = true;
  for (const stmt of stmts) {
    const kind = stmt.kind;
    let x: usize | null;
    switch (kind.kind) {
      case StmtKindTag.Import:
      case StmtKindTag.ImportEquals:
      case StmtKindTag.ExportNamed:
        x = 1;
        break;
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportAsNamespace:
        x = null;
        break;
      default:
        x = 0;
    }
    if (x !== null) sum += x;
    if (x === null) {
      found = false;
      break;
    }
  }
  if (!(found && sum === statementCount)) return null;
  const specifierUses = file.specifierUses;
  const dynamic = pinned(new Vec<[u32, u32]>());
  for (const specifierUse of specifierUses) {
    if (!(specifierKindIsDynamic(specifierUse.kind) && atomIsSome(specifierUse.spec))) continue;
    dynamic.push([specifierUse.pos, specifierUse.spec]);
  }
  sortByU32<[u32, SemaAtom]>(dynamic.all(), it => it[0]);
  for (const item of dynamic.all()) specifiers.push(item[1]);
  const seen = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  specifiers.retain(given => seen.insert(given));
  return specifiers;
}
