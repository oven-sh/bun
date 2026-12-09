"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import { KNOWN_default, OfU32, type SemaAtom, atomIsNone, atomIsSome } from "../../atom.ts";
import { type BoundInGrowable, type Decl, DeclKind, type SymbolId, scopeIdIsNone, symbolIdIsNone } from "../index.ts";
import { EarlyRedeclaration } from "../runtime.ts";
import { createsBinding, declarationSymbol, forEachName } from "./declaration-kinds.ts";
import {
  FLAGS_AMBIENT,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_STATIC,
  FnBodyKind,
  type Member,
  type MemberId,
  MemberKind,
  ModuleNameKind,
  NOTABLE_CLASS_MEMBER,
  type PatId,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  exportSpecIdFrom,
  fnIdIsSome,
  memberIdFrom,
  stmtIdFrom,
  varDeclIdFrom,
} from "../../hir.ts";
import type { FileInInArena } from "../../node.ts";

export function findDuplicateNames(hir: Pinned<FileInInArena>, bound: BoundInGrowable): Vec<EarlyRedeclaration> {
  "use inline";
  const names = pinned(new DuplicateNames(hir, bound, new Vec<EarlyRedeclaration>()));
  names.checkPrivateNames();
  names.checkExportedNames();
  return names.redeclarations.moved();
}

function isAccessorPair(first: Member, second: Member): boolean {
  const kind = first.kind;
  const secondKind = second.kind;
  return (
    ((kind === MemberKind.Getter && secondKind === MemberKind.Setter) ||
      (kind === MemberKind.Setter && secondKind === MemberKind.Getter)) &&
    ((first.flags & FLAGS_STATIC) !== 0) === ((second.flags & FLAGS_STATIC) !== 0)
  );
}

function isSignature(hir: Pinned<FileInInArena>, member: Member): boolean {
  "use inline";
  return fnIdIsSome(member.func) && hir.fns[member.func].body.kind === FnBodyKind.None;
}

class DuplicateNames implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: BoundInGrowable,
    readonly redeclarations: Inline<Pinned<Vec<EarlyRedeclaration>>>,
  ) {}

  checkPrivateNames(this: Pinned<DuplicateNames>): void {
    const hir = this.hir;
    if ((hir.rareSyntax & NOTABLE_CLASS_MEMBER) === 0) return;
    const seen = pinned(HashMap.default2<SemaAtom, [MemberId, u32], typeof OfU32>(OfU32));
    for (let index = 0; index < hir.classes.length; index++) {
      const class_ = hir.classes[index];
      if (scopeIdIsNone(this.bound.classScope.room[index]) || (class_.flags & FLAGS_AMBIENT) !== 0) continue;
      seen.clear();
      const from = class_.members.start;
      const end = (class_.members.start + class_.members.len) >>> 0;
      for (let i = from; i < end; i++) {
        const member = memberIdFrom(i);
        const key = hir.members[member].key;
        if (key.kind !== PropKeyKind.Private) continue;
        const name = key.value;
        if (isSignature(hir, hir.members[member])) continue;
        const entry = seen.entry(name);
        if (entry.kind === EntryKind.Vacant) {
          const entry2 = entry.value;
          const at = entry2.rows.add(entry2.hash, entry2.key, [member, 1]);
        } else {
          const entry2 = entry.value;
          const [first, count] = entry2.rows.values.room[entry2.at];
          const value = (count + 1) >>> 0;
          const at = entry2.at;
          entry2.rows.values.room[at] = [first, value];
          if (count > 1 || !isAccessorPair(hir.members[first], hir.members[member])) {
            const earlier: Decl = { kind: DeclKind.Member, value: first };
            const later: Decl = { kind: DeclKind.Member, value: member };
            this.redeclarations.push(new EarlyRedeclaration(earlier, later));
          }
        }
      }
    }
  }

  checkExportedNames(this: Pinned<DuplicateNames>): void {
    const hir = this.hir;
    if (!hir.hasModuleSyntax) return;
    const names = pinned(HashMap.default2<SemaAtom, [Decl, SymbolId], typeof OfU32>(OfU32));
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      this.checkExportedStatement(statement, names);
    }
  }

  checkExportedStatement(
    this: Pinned<DuplicateNames>,
    statement: StmtId,
    names: Pinned<HashMap<SemaAtom, [Decl, SymbolId], typeof OfU32>>,
  ): void {
    const hir = this.hir;
    const kind = hir.stmts[statement].kind;
    switch (kind.kind) {
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        const self = hir.exports[export_].items;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i = from; i < end; i++) {
          const specifier = exportSpecIdFrom(i);
          const decl: Decl = { kind: DeclKind.ExportSpec, value: specifier };
          if (createsBinding(hir, this.bound, decl)) this.checkExportedName(names, hir.exportSpecs[specifier].exported, decl);
        }
        return;
      }
      case StmtKindTag.ExportStar: {
        const alias = kind.alias;
        const decl: Decl = { kind: DeclKind.ExportStarAs, value: statement };
        if (atomIsSome(alias) && createsBinding(hir, this.bound, decl)) {
          this.checkExportedName(names, alias, decl);
          return;
        }
        return;
      }
      case StmtKindTag.ExportDefault:
        this.checkExportedName(names, KNOWN_default, { kind: DeclKind.ExportExpr, value: statement });
        return;
      case StmtKindTag.Var: {
        const list = kind.value;
        const from = list.start;
        const end = (list.start + list.len) >>> 0;
        for (let i = from; i < end; i++) {
          const declaration = varDeclIdFrom(i);
          if ((hir.varDecls[declaration].flags & FLAGS_EXPORT) !== 0) this.checkExportedPattern(names, hir.varDecls[declaration].pat);
        }
        return;
      }
      case StmtKindTag.Fn: {
        const f = kind.value;
        this.checkExportedDeclaration(names, { kind: DeclKind.Fn, value: f }, hir.fns[f].name);
        return;
      }
      case StmtKindTag.Class: {
        const c = kind.value;
        this.checkExportedDeclaration(names, { kind: DeclKind.Class, value: c }, hir.classes[c].name);
        return;
      }
      case StmtKindTag.Enum: {
        const e = kind.value;
        const list = hir.enums;
        this.checkExportedDeclaration(names, { kind: DeclKind.Enum, value: e }, (list !== null ? list.all() : [])[e].name);
        return;
      }
      case StmtKindTag.Module: {
        const m = kind.value;
        const list = hir.modules;
        const moduleName = (list !== null ? list.all() : [])[m].name;
        if (moduleName.kind === ModuleNameKind.Ident) {
          const name = moduleName.value;
          this.checkExportedDeclaration(names, { kind: DeclKind.Module, value: m }, name);
          return;
        }
        return;
      }
      case StmtKindTag.ImportEquals: {
        const i = kind.value;
        const list = hir.importEquals;
        this.checkExportedDeclaration(names, { kind: DeclKind.ImportEquals, value: i }, (list !== null ? list.all() : [])[i].name);
        return;
      }
      case StmtKindTag.Empty:
      case StmtKindTag.Debugger:
      case StmtKindTag.Expr:
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.Return:
      case StmtKindTag.If:
      case StmtKindTag.For:
      case StmtKindTag.ForIn:
      case StmtKindTag.ForOf:
      case StmtKindTag.While:
      case StmtKindTag.DoWhile:
      case StmtKindTag.Block:
      case StmtKindTag.Switch:
      case StmtKindTag.Try:
      case StmtKindTag.Throw:
      case StmtKindTag.Break:
      case StmtKindTag.Continue:
      case StmtKindTag.Labeled:
      case StmtKindTag.Import:
      case StmtKindTag.ExportAssign:
      case StmtKindTag.ExportAsNamespace:
      case StmtKindTag.With:
      case StmtKindTag.Directive:
        return;
    }
  }

  checkExportedPattern(
    this: Pinned<DuplicateNames>,
    names: Pinned<HashMap<SemaAtom, [Decl, SymbolId], typeof OfU32>>,
    pattern: PatId,
  ): void {
    forEachName(this.hir, pattern, (pat, name) => {
      const decl: Decl = { kind: DeclKind.Var, value: pat };
      if (createsBinding(this.hir, this.bound, decl)) {
        this.checkExportedName(names, name, decl);
        return;
      }
    });
  }

  checkExportedDeclaration(
    this: Pinned<DuplicateNames>,
    names: Pinned<HashMap<SemaAtom, [Decl, SymbolId], typeof OfU32>>,
    decl: Decl,
    name: SemaAtom,
  ): void {
    const flags = this.bound.modifierFlags(this.hir, decl);
    if ((flags & (FLAGS_EXPORT | FLAGS_DEFAULT)) !== 0 && createsBinding(this.hir, this.bound, decl)) {
      const isDefault = (flags & FLAGS_DEFAULT) !== 0;
      this.checkExportedName(names, isDefault ? KNOWN_default : name, decl);
    }
  }

  checkExportedName(
    this: Pinned<DuplicateNames>,
    names: Pinned<HashMap<SemaAtom, [Decl, SymbolId], typeof OfU32>>,
    name: SemaAtom,
    later: Decl,
  ): void {
    if (atomIsNone(name)) return;
    const symbol = declarationSymbol(this.bound, later);
    const namesEntry = names.entry(name);
    if (namesEntry.kind === EntryKind.Vacant) {
      const entry = namesEntry.value;
      entry.rows.add(entry.hash, entry.key, [later, symbol]);
      return;
    }
    const entry = namesEntry.value;
    const [earlier, earlierSymbol] = entry.rows.values.room[entry.at];
    let isExportedTwice: boolean;
    if (earlier.kind === DeclKind.Var && later.kind === DeclKind.Var) {
      isExportedTwice = true;
    } else {
      const it = name === KNOWN_default && holdsFor(earlier, decl => !(decl.kind === DeclKind.Module || decl.kind === DeclKind.Enum));
      isExportedTwice = it && !(later.kind === DeclKind.Module || later.kind === DeclKind.Enum);
    }
    // A type of the name between them may have given them two symbols.
    let shareOneObject: boolean;
    if ((earlier.kind === DeclKind.Class || earlier.kind === DeclKind.Fn) && later.kind === DeclKind.Module) {
      shareOneObject = true;
    } else {
      shareOneObject =
        (earlier.kind === DeclKind.Module || earlier.kind === DeclKind.Enum) &&
        (later.kind === DeclKind.Module || later.kind === DeclKind.Enum);
    }
    const areTwoExports = symbol !== earlierSymbol && !shareOneObject;
    if (symbolIdIsNone(symbol) || areTwoExports || isExportedTwice) this.redeclarations.push(new EarlyRedeclaration(earlier, later));
  }
}
