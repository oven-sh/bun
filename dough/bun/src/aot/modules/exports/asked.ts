"use on demand";
"use among threads";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, filled, madeTimes, mappedList, pinned, searchBy, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { type DynamicStarTargets, DynamicStarTargetsKind, ResolutionKind, capturedResolution, findTable } from "../exports.ts";
import { type ExportEntries, ExportEntryKind } from "./entries.ts";
import { SitePartKind } from "../failures.ts";
import { type ImportedItem, ImportedItemKind, type MockedModules } from "../imports.ts";
import type { BindInput } from "../index.ts";
import type { ModuleSet } from "../module-set.ts";
import { findOutermostTypeAssertion } from "../namespace-members.ts";
import { type ModuleRef, ModuleRefKind } from "../plan.ts";
import { ScannedSiteKind, type Scans, importPhase } from "../requests.ts";
import { ImportPhase } from "../../../codegen/aot-schema.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { ownNext } from "../../../common/traits.ts";
import "../../../model/rustc-hash.ts";
import { HashMap, IntoKeys } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { KNOWN_default, KNOWN_then, OfU32, type SemaAtom, atomIsSome, esModule } from "../../../sema/atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  ParentKind,
  type SymbolId,
  symbolIdCmp,
  symbolIdIsSome,
} from "../../../sema/bind/index.ts";
import { BindingTag } from "../../../sema/bind/runtime.ts";
import { type ExprId, ExprKindTag, UnOp, exprIdSome, importSpecIdFrom } from "../../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, getValueOfMemberKey } from "../../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag } from "../../../sema/import-sites.ts";
import { type FileInInArena, NodeDataKind } from "../../../sema/node.ts";
import type { FileId } from "../../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, filesAnalysis, filesCompiled } from "../../../sema/program/code-graph.ts";
import { ExternalKind } from "../../../sema/resolve/code.ts";
import { sharedSortByKey } from "../../../sema/util.ts";

export class Stars implements Value {
  constructor(
    public edges: Lasting<Pinned<Vec<u32>>[]>,
    readonly isTakenByStar: Lasting<boolean[]>,
    readonly componentOf: Lasting<u32[]>,
    readonly components: Lasting<Pinned<Vec<usize>>[]>,
    readonly dynamicTargets: Lasting<DynamicStarTargets[]>,
  ) {}
}

export class AskedNames implements Value {
  constructor(
    readonly isWhole: Pinned<Vec<boolean>>,
    readonly names: Pinned<HashSet<SemaAtom, typeof OfU32>>,
    readonly leftOut: Pinned<HashSet<SemaAtom, typeof OfU32>>,
  ) {}

  static everything(componentCount: usize): AskedNames {
    return new AskedNames(vecOf(filled(componentCount, true)), HashSet.default2(OfU32), HashSet.default2(OfU32));
  }

  contains(component: usize, name: SemaAtom): boolean {
    if (this.isWhole.room[component]) return true;
    return this.names.has(name);
  }

  withIsWhole(component: usize): boolean {
    return this.isWhole.room[component];
  }

  static find(
    input: Pinned<BindInput>,
    scans: Pinned<Scans>,
    modules: Pinned<ModuleSet>,
    entries: Lasting<Pinned<ExportEntries>[]>,
    tableFiles: Lasting<FileId[]>,
    mocked: Pinned<MockedModules>,
    stars: Pinned<Stars>,
  ): AskedNames {
    const everything = (): AskedNames => AskedNames.everything(stars.components.length);
    const all = modules.externalKinds.all();
    const codeOutOfSightNamesFiles =
      (input.runsInPlace || input.filesAreNamedOutOfSight) && all.some(x => x[1] === ExternalKind.UncompiledCode);
    if (
      entries.every(x => x.stars.length === 0) ||
      input.runsTests ||
      input.mocksAnyModule ||
      input.handsOnAnyModule ||
      input.anyModuleLoadsAgain ||
      codeOutOfSightNamesFiles ||
      !mocked.isEmpty()
    )
      return everything();
    const files = input.files;
    const isDynamic = (targets: DynamicStarTargets): boolean => targets.kind !== DynamicStarTargetsKind.Empty;
    const isWhole = mappedList<DynamicStarTargets, boolean>(stars.dynamicTargets, item => isDynamic(item));
    const componentOf = (module: ModuleRef): usize | null => {
      const tableFile = modules.tableFile(module);
      if (tableFile === null) return null;
      const table = findTable(tableFiles, { kind: ModuleRefKind.File, value: tableFile });
      if (table === null) return null;
      return stars.componentOf[table];
    };
    const all2: Lasting<u32[]> = [KNOWN_then, esModule];
    const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    for (const value of all2) set.insert(value);
    set.extend2(files.atoms.lookup(letters("module.exports")));
    const owners = pinned(HashMap.default2<SemaAtom, u32, typeof OfU32>(OfU32));
    const moreThanVariables = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    const each = pinned(new Vec<u32>());
    const handedOn = pinned(vecOf(madeTimes(stars.components.length, (): Pinned<Vec<u32>> => each.clone())));
    const comesToRun = mappedList<DynamicStarTargets, boolean>(stars.dynamicTargets, item => isDynamic(item));
    for (let table = 0; table < entries.length; table++) {
      const module = entries[table];
      // A declaration file that code names has an empty table and no scan.
      const scan = scans.find(module.file);
      if (scan === null) continue;
      const sites = scan.sites;
      const isAmongStars = module.stars.length !== 0 || stars.isTakenByStar[table];
      const exportEntrys = module.own.all();
      for (const [name, entry] of exportEntrys) {
        let isVariable: boolean;
        matched: {
          let site: u32;
          switch (entry.kind) {
            case ExportEntryKind.Local:
              isVariable = true;
              break matched;
            case ExportEntryKind.Indirect: {
              const { site, name: asked, written } = entry;
              set.insert(asked);
              const handingOn = stars.componentOf[table];
              const sitesSite = sites.room[site];
              if (sitesSite.kind === ScannedSiteKind.Module) {
                const target = sitesSite.value;
                const component = componentOf(target);
                if (component !== null) {
                  handedOn.room[handingOn].push(component >>> 0);
                } else {
                  const mayYieldToStars =
                    written !== null && module.stars.length !== 0 && name !== KNOWN_default && asked !== KNOWN_default;
                  const found = capturedResolution(modules, target, asked);
                  comesToRun.room[handingOn] ||= mayYieldToStars || found.kind === ResolutionKind.LiveName;
                }
              }
              isVariable = false;
              break matched;
            }
            case ExportEntryKind.Namespace:
              site = entry.site;
              break;
            case ExportEntryKind.ImportedNamespace:
              site = entry.site;
              break;
          }
          const sitesSite = sites.room[site];
          if (sitesSite.kind === ScannedSiteKind.Module) {
            const target = sitesSite.value;
            const component = componentOf(target);
            if (component !== null) isWhole.room[component] = true;
          }
          isVariable = false;
        }
        if (!isVariable) moreThanVariables.insert(name);
        if (isAmongStars && (!isVariable || owners.insert(name, table >>> 0) !== null)) set.insert(name);
      }
    }
    const entryPoints = input.sources.getEntryPoints();
    const filesEntryPoints = files.codeGraph.entryPoints;
    for (const entryPoint of entryPoints) {
      const entryPoint2 = entryPoint.file;
      const component = componentOf({ kind: ModuleRefKind.File, value: entryPoint2 });
      if (component !== null) isWhole.room[component] = true;
    }
    for (const entryPoint of filesEntryPoints) {
      const component = componentOf({ kind: ModuleRefKind.File, value: entryPoint });
      if (component !== null) isWhole.room[component] = true;
    }
    const hasStars = (component: usize): boolean => {
      return stars.components[component].all().some(x => entries[x].stars.length !== 0);
    };
    for (const file of modules.compiledFiles.all()) {
      const hir = files.hir(file);
      const bound = files.bound(file);
      const scan = scans.of(file);
      const namespaces = pinned(new Vec<[u32, usize]>());
      const mayHoldObjects = pinned(new Vec<[u32, usize]>());
      const importSites = filesAnalysis(files, file).importSites;
      const scannedSites = scan.sites.all();
      const count = Math.min(importSites.length, scannedSites.length);
      for (let i = 0; i < count; i++) {
        const site = importSites[i];
        const scanned = scannedSites[i];
        const kind = site.kind;
        if (!(kind.kind === ImportSiteKindTag.ExportStar || kind.kind === ImportSiteKindTag.ExportFrom)) {
          switch (scanned.kind) {
            case ScannedSiteKind.Unresolved:
            case ScannedSiteKind.Erased:
              break;
            case ScannedSiteKind.Module: {
              if (kind.kind === ImportSiteKindTag.Import) {
                const target = scanned.value;
                const id = kind.value;
                const import_ = hir.imports[id];
                let default_: [Decl, ImportedItem] | null;
                if (atomIsSome(import_.default_)) {
                  const start = import_.defaultPos;
                  const importedItem: ImportedItem = {
                    kind: ImportedItemKind.Name,
                    name: KNOWN_default,
                    part: { kind: SitePartKind.Name, value: 0 },
                    range: [start, (start + (files.atoms.bytes(import_.default_).length >>> 0)) >>> 0],
                  };
                  default_ = [{ kind: DeclKind.ImportDefault, value: id }, importedItem];
                } else {
                  default_ = null;
                }
                let namespace: [Decl, ImportedItem] | null;
                if (atomIsSome(import_.namespace)) {
                  const importedItem: ImportedItem = { kind: ImportedItemKind.Namespace, value: importPhase(hir, id) };
                  namespace = [{ kind: DeclKind.ImportNamespace, value: id }, importedItem];
                } else {
                  namespace = null;
                }
                const from = import_.named.start;
                const end = (import_.named.start + import_.named.len) >>> 0;
                const count = end - from;
                const decls: Lasting<[Decl, ImportedItem][]> = default_ !== null ? [default_] : [];
                const decls2: Lasting<[Decl, ImportedItem][]> = namespace !== null ? [namespace] : [];
                const vec = pinned(new Vec<[Decl, ImportedItem]>());
                vec.add(decls);
                vec.add(decls2);
                for (let i2 = 0; i2 < count; i2++) {
                  const position = 1 + i2;
                  const specifierId = importSpecIdFrom(from + i2);
                  const specifier = hir.importSpecs[specifierId];
                  const importedItem: ImportedItem = {
                    kind: ImportedItemKind.Name,
                    name: specifier.imported,
                    part: { kind: SitePartKind.Name, value: position },
                    range: [specifier.start, specifier.end],
                  };
                  vec.push([{ kind: DeclKind.ImportSpec, value: specifierId }, importedItem]);
                }
                const vecDecls = vec.all();
                for (const [declaration, item] of vecDecls) {
                  const symbol = bound.declaredSymbol(declaration);
                  if (item.kind === ImportedItemKind.Name) {
                    const name = item.name;
                    set.insert(name);
                    if (moreThanVariables.find(name) !== null && symbolIdIsSome(symbol)) {
                      const component = componentOf(target);
                      if (component !== null) mayHoldObjects.push([symbol, component]);
                    }
                    continue;
                  }
                  const phase2 = item.value;
                  const component = componentOf(target);
                  if (component === null) continue;
                  const isFollowed = phase2 === ImportPhase.Evaluation && symbolIdIsSome(symbol) && !bound.isVisibleToEval(symbol);
                  if (isFollowed) namespaces.push([symbol, component]);
                  else isWhole.room[component] = true;
                }
                break;
              }
              const target = scanned.value;
              const component = componentOf(target);
              if (component !== null) isWhole.room[component] = true;
              break;
            }
            case ScannedSiteKind.Candidates: {
              const range = scanned.value;
              const spelled = subarray(scan.spellings.room, range[0], range[1]);
              for (const component of spelled) {
                const component2 = componentOf(component.module);
                if (component2 === null) continue;
                isWhole.room[component2] = true;
              }
              break;
            }
            case ScannedSiteKind.AllModules:
              return everything();
          }
        }
      }
      const compiledModule = filesCompiled(files, file);
      const codeAnswers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.impliedAnswers : [];
      for (const answer of codeAnswers) {
        if (answer.kind === CodeAnswerKind.File) {
          const target = answer.value;
          if (filesCompiled(files, target) !== null) {
            const component = componentOf({ kind: ModuleRefKind.File, value: target });
            if (component !== null) isWhole.room[component] = true;
          }
        }
      }
      namespaces.retain(([, component]: [SymbolId, usize]): boolean => {
        return !isWhole.room[component] && hasStars(component);
      });
      mayHoldObjects.retain(([, component]: [SymbolId, usize]): boolean => {
        return !isWhole.room[component] && hasStars(component);
      });
      if (mayHoldObjects.length !== 0) {
        sharedSortByKey(
          mayHoldObjects.all(),
          ([symbol]: [SymbolId, usize]): SymbolId => {
            return symbol;
          },
          u32Cmp,
        );
        const end = hir.exprs.length;
        for (let reference = 0; reference < end; reference++) {
          if (bound.isEvaluatedIdent(reference)) {
            const binding = bound.binding(reference);
            if (binding.kind === BindingTag.Symbol) {
              const symbol = binding.value;
              const position = searchBy(mayHoldObjects.all(), x => symbolIdCmp(x[0], symbol));
              if (!(position instanceof ThrownUsize) && isObjectOfCalledMember(hir, bound, reference))
                isWhole.room[mayHoldObjects.room[position][1]] = true;
            }
          }
        }
      }
      if (namespaces.length !== 0) {
        sharedSortByKey(
          namespaces.all(),
          ([symbol]: [SymbolId, usize]): SymbolId => {
            return symbol;
          },
          u32Cmp,
        );
        const analysis = filesAnalysis(files, file);
        const list = hir.importEquals;
        const end = (list !== null ? list.all() : []).length;
        const implicitReferences = bound.runtime.implicitReferences();
        const lookAt = (symbol: SymbolId): void => {
          const found = searchBy(namespaces.all(), x => symbolIdCmp(x[0], symbol));
          if (!(found instanceof ThrownUsize)) {
            isWhole.room[namespaces.room[found][1]] = true;
            return;
          }
        };
        for (let binding = 0; binding < end; binding++) {
          const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: binding });
          const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
          const binding2 = isEvaluated ? bound.entityRootBinding(binding) : null;
          if (binding2 === null) continue;
          if (binding2.kind === BindingTag.Symbol) {
            const symbol = binding2.value;
            lookAt(symbol);
          }
        }
        for (const binding of implicitReferences) {
          const node = binding.node;
          if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
          const binding2 = binding.binding;
          if (binding2.kind === BindingTag.Symbol) {
            const symbol = binding2.value;
            lookAt(symbol);
          }
        }
        const end2 = hir.exprs.length;
        for (let reference = 0; reference < end2; reference++) {
          if (!bound.isEvaluatedIdent(reference)) continue;
          const binding = bound.binding(reference);
          if (binding.kind !== BindingTag.Symbol) continue;
          const symbol = binding.value;
          const name = findNameReadOff(hir, bound, reference);
          if (name !== null && name !== esModule) {
            if (!(searchBy(namespaces.all(), x => symbolIdCmp(x[0], symbol)) instanceof ThrownUsize)) set.insert(name);
          } else {
            lookAt(symbol);
          }
        }
      }
    }
    const each2 = pinned(new Vec<u32>());
    const asking = pinned(vecOf(madeTimes(stars.components.length, (): Pinned<Vec<u32>> => each2.clone())));
    const components = stars.components;
    for (let component = 0; component < components.length; component++) {
      const members = components[component];
      const all = members.all();
      const handedOnAll = handedOn.room[component].all();
      for (const part of all) {
        for (const target of stars.edges[part].all()) {
          const starsTarget = stars.componentOf[target];
          asking.room[starsTarget].push(component >>> 0);
        }
      }
      for (const target of handedOnAll) asking.room[target].push(component >>> 0);
    }
    const end = comesToRun.length;
    const reached = pinned(new Vec<usize>());
    for (let item = 0; item < end; item++) {
      if (!comesToRun.room[item]) continue;
      reached.push(item);
    }
    for (const component of reached.all()) {
      const more = hasStars(component);
      isWhole.room[component] ||= more;
    }
    while (reached.length > 0) {
      const component = reached.pop();
      for (const above of asking.room[component].all()) {
        const old = comesToRun.room[above];
        comesToRun.room[above] = true;
        if (!old) {
          const more = hasStars(above);
          isWhole.room[above] ||= more;
          reached.push(above);
        }
      }
    }
    const isWholeEnd = isWhole.length;
    const followed = pinned(new Vec<usize>());
    for (let item = 0; item < isWholeEnd; item++) {
      if (!isWhole.room[item]) continue;
      followed.push(item);
    }
    while (followed.length > 0) {
      const component = followed.pop();
      const all = stars.components[component].all();
      const handedOnAll = handedOn.room[component].all();
      for (const part of all) {
        for (const target of stars.edges[part].all()) {
          const starsTarget = stars.componentOf[target];
          const old = isWhole.room[starsTarget];
          isWhole.room[starsTarget] = true;
          if (!old) followed.push(starsTarget);
        }
      }
      for (const target of handedOnAll) {
        const old = isWhole.room[target];
        isWhole.room[target] = true;
        if (!old) followed.push(target);
      }
    }
    const iterator: Pinned<IntoKeys<SemaAtom, u32>> = new IntoKeys<SemaAtom, u32>(owners.intoIter());
    const set2 = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    for (;;) {
      const value = iterator.next(ownNext);
      if (value === null) break;
      if (set.has(value)) continue;
      set2.insert(value);
    }
    return new AskedNames(isWhole, set, set2);
  }
}

function isObjectOfCalledMember(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, reference: ExprId): boolean {
  const object = findOutermostTypeAssertion(hir, bound, reference);
  const parentOfExpr = bound.parentOfExpr(object);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const member = parentOfExpr.value;
  const key = fileInMemberKey(hir, member);
  if (key === null || key[0] !== object) return false;
  const callee = findOutermostTypeAssertion(hir, bound, member);
  const boundParentOfExpr = bound.parentOfExpr(callee);
  if (boundParentOfExpr.kind !== ParentKind.Expr) return false;
  const user = boundParentOfExpr.value;
  const exprId = exprIdSome(user);
  const exprKind = exprId !== null ? hir.exprs[exprId].kind : null;
  if (exprKind !== null && (exprKind.kind === ExprKindTag.Call || exprKind.kind === ExprKindTag.TaggedTemplate)) {
    const call = exprKind.value;
    return hir.calls[call].callee === callee;
  }
  return false;
}

function findNameReadOff(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, reference: ExprId): SemaAtom | null {
  const parentOfExpr = bound.parentOfExpr(reference);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const member = parentOfExpr.value;
  const key = fileInMemberKey(hir, member);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  const isResolvedAtRunTime = (): boolean => {
    const scope = bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: reference });
    return scope !== null;
  };
  const outermost = findOutermostTypeAssertion(hir, bound, member);
  if (object !== reference || isResolvedAtRunTime() || bound.getAssignmentTarget(hir, outermost) !== null) return null;
  const boundParentOfExpr = bound.parentOfExpr(outermost);
  if (boundParentOfExpr.kind !== ParentKind.Expr) return name;
  const user = boundParentOfExpr.value;
  const exprId = exprIdSome(user);
  const exprKind = exprId !== null ? hir.exprs[exprId].kind : null;
  let isOnlyRead: boolean;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Unary) {
    const op = exprKind.op;
    let holds: boolean;
    switch (op) {
      case UnOp.Delete:
      case UnOp.PreInc:
      case UnOp.PreDec:
      case UnOp.PostInc:
      case UnOp.PostDec:
        holds = true;
        break;
      default:
        holds = false;
    }
    isOnlyRead = !holds;
  } else if (exprKind !== null && exprKind.kind === ExprKindTag.Assign) {
    isOnlyRead = exprKind.target !== outermost;
  } else if (exprKind !== null && (exprKind.kind === ExprKindTag.Call || exprKind.kind === ExprKindTag.TaggedTemplate)) {
    const call = exprKind.value;
    isOnlyRead = hir.calls[call].callee !== outermost;
  } else {
    isOnlyRead = true;
  }
  return isOnlyRead ? name : null;
}
