"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { Vec, mappedList, pinned, sortPart } from "../../../rust/vec.ts";
import { BuiltinNames } from "../builtins/names.ts";
import { namedValueOf, prototypeOperationOf } from "../builtins/prototype-operations.ts";
import { ImportTargets, ResolveInput, type ResolvedBuiltins, SourceDialect, resolveFile } from "../builtins/resolve.ts";
import type { Platforms } from "../builtins/table/entries.ts";
import { hostPlatform } from "../load/index.ts";
import type { BuiltinId, RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import { MemberLookupKind, canonicalId, existsOn, member as aotBuiltinTableMember } from "../../codegen/aot-builtin-table.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import type { BoundInInArena, SymbolId } from "../../sema/bind/index.ts";
import { type LinkedBinding, LinkedBindingKind, type LoadedValue, staticReferent_UnlinkedFiles } from "../../sema/bind/static-referent.ts";
import type { ClassDeclaration } from "../../sema/check/aot/answers.ts";
import { type NamedValue, NamedValues, PrototypeOperationKind, findLibraryDeclaration } from "../../sema/check/aot/prototype-links.ts";
import type { ExprId } from "../../sema/hir.ts";
import { type ImportSite, type ImportSiteKind, importSiteKindCmp } from "../../sema/import-sites.ts";
import type { FileInInArena } from "../../sema/node.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";

export class UnlinkedFilesAsNamedValues extends NamedValues {
  constructor(readonly it: Gc<Ref<UnlinkedFiles>>) {
    super();
  }

  findNamedValue(a: u32, b: u32): NamedValue | null {
    return this.it.value.findNamedValue(a, b);
  }

  findLibraryDeclaration(a: u32, b: u32): ClassDeclaration | null {
    return findLibraryDeclaration(this.it.value, a, b);
  }
}

export class UnlinkedFiles implements Value {
  constructor(
    readonly files: Files,
    readonly builtinNames: Pinned<BuiltinNames>,
    readonly platform: Platforms,
    readonly builtins: Pinned<Vec<Pinned<ResolvedBuiltins> | null>>,
  ) {}

  static new(files: Files): UnlinkedFiles {
    const builtinNames = BuiltinNames.new(files.atoms);
    const platform = hostPlatform();
    const builtins = pinned(new Vec<Pinned<ResolvedBuiltins> | null>());
    const x = (): Pinned<ResolvedBuiltins> | null => null;
    builtins.resizeWith(files.modules.length, x);
    for (const file of files.codeGraph.compiledFiles) {
      const hir = files.hir(file);
      const bound = files.bound(file);
      if (hir.ranOutOfStack || bound.ranOutOfStack) continue;
      const analysis = filesAnalysis(files, file);
      const importSites = analysis.importSites;
      const targets = mappedList<ImportSite, [ImportSiteKind, RuntimeModule | null]>(importSites, item => [item.kind, null]);
      sortPart(targets.room, 0, targets.length, (x, y) => importSiteKindCmp(x[0], y[0]));
      const next = resolveFile(
        new ResolveInput(
          hir,
          bound,
          analysis.decisions,
          files.atoms,
          analysis.moduleFormat,
          ImportTargets.new(targets.all()),
          builtinNames,
          platform,
          SourceDialect.Program,
          /* replaced */ [],
          /* runsTests */ false,
          /* holdsLanguage */ true,
          /* isTextAsked */ false,
        ),
      );
      builtins.room[file] = next;
    }
    return new UnlinkedFiles(files, builtinNames, platform, builtins);
  }

  hir(file: FileId): Pinned<FileInInArena> {
    "use inline";
    return this.files.hir(file);
  }

  bound(file: FileId): Pinned<BoundInInArena> {
    "use inline";
    return this.files.bound(file);
  }

  builtinOfExpression(file: FileId, expr: ExprId): BuiltinId | null {
    "use inline";
    const builtins = this.builtins.room[file];
    if (builtins === null) return null;
    return builtins.builtinOfExpression(expr);
  }

  builtinMember(holder: BuiltinId, name: SemaAtom): BuiltinId | null {
    const builtinName = this.builtinNames.get(name);
    if (builtinName === null) return null;
    const memberLookup = aotBuiltinTableMember(holder, builtinName);
    if (memberLookup.kind === MemberLookupKind.Found) {
      const member = memberLookup.value;
      if (existsOn(member, this.platform)) return canonicalId(member);
    }
    return null;
  }

  linkedBinding(given: FileId, given2: SymbolId): LinkedBinding<true> {
    return { kind: LinkedBindingKind.Unknown };
  }

  moduleExport(given: true, given2: SemaAtom): LinkedBinding<true> {
    return { kind: LinkedBindingKind.Unknown };
  }

  loadedValue(given: FileId, given2: ExprId): LoadedValue<true> | null {
    return null;
  }

  isDeadStore(file: FileId, target: ExprId): boolean {
    return filesAnalysis(this.files, file).decisions.isDeadExpr(target);
  }

  findTargetOfCopiedProperties(builtin: BuiltinId): u32 | null {
    "use inline";
    const prototypeOperation = prototypeOperationOf(builtin);
    if (prototypeOperation === null) return null;
    if (prototypeOperation.kind === PrototypeOperationKind.CopyProperties) return prototypeOperation.target;
    return null;
  }

  findNamedValue(file: FileId, expression: ExprId): NamedValue | null {
    return namedValueOf(staticReferent_UnlinkedFiles(this, file, expression).referent);
  }
}
