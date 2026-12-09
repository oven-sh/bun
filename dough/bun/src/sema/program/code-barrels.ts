"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, madeTimes, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { u32Cmp } from "../../common/answers.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom } from "../atom.ts";
import { type BoundInInArena, OfSymbolId, type SymbolId } from "../bind/index.ts";
import type { ImportSiteKind } from "../import-sites.ts";
import { ModuleFormat } from "../module-format.ts";
import type { FileInInArena } from "../node.ts";
import { ObjectReads, Summary } from "./code-barrels/object-reads.ts";
import { type LoadedCode, candidatesOf, fileOf, fileOfCandidate } from "./code-imports.ts";
import type { CodeLoadContext, LoadKey } from "./code-load.ts";
import {
  type CodeFile,
  CodeResolutionKind,
  type ComputedCandidate,
  type SiteResolution,
  SiteResolutionKind,
  resolverIsFoundWithSideEffects,
} from "../resolve/code.ts";
import { DeclaredSideEffectsKind } from "../resolve/code-host.ts";
import { sharedSortUnstableByKey } from "../util.ts";

function cloneAsked(asked: Asked): Asked {
  switch (asked.kind) {
    case AskedKind.Names:
      return { kind: AskedKind.Names, value: pinned(asked.value.clone()) };
    case AskedKind.All:
      return { kind: AskedKind.All };
  }
}

export const NOT_LOADED: u32 = 0xffffffff;

export const enum AskedKind {
  Names,
  All,
}
export type Asked = { readonly kind: AskedKind.Names; readonly value: Pinned<Vec<SemaAtom>> } | { readonly kind: AskedKind.All };

export class WaitingSite implements Value {
  constructor(
    readonly site: u32,
    readonly target: u32 | null,
  ) {}
}

export class BarrelShape implements Value {
  constructor(
    readonly canWait: Pinned<Vec<WaitingSite>>,
    readonly exports: Pinned<Vec<[SemaAtom, u32]>>,
  ) {}

  static default(): BarrelShape {
    "use inline";
    return new BarrelShape(new Vec<WaitingSite>(), new Vec<[u32, u32]>());
  }
}

export class ImportRequests implements Value {
  constructor(
    readonly asked: Inline<Pinned<Vec<Asked>>>,
    public barrel: BarrelShape | null,
  ) {}

  moved(): ImportRequests {
    return new ImportRequests(this.asked.moved(), this.barrel);
  }

  become(this: Pinned<ImportRequests>, other: ImportRequests): void {
    this.asked.become(other.asked);
    this.barrel = other.barrel;
  }

  static default(): ImportRequests {
    return new ImportRequests(new Vec<Asked>(), null);
  }
}

class WaitingBarrel implements Value {
  constructor(
    readonly sites: Inline<Pinned<Vec<WaitingSite>>>,
    readonly isWaiting: Inline<Pinned<Vec<boolean>>>,
    public waitingCount: usize,
    readonly siteOfExport: Inline<Pinned<HashMap<SemaAtom, u32, typeof OfU32>>>,
    readonly asked: Inline<Pinned<Vec<Asked>>>,
  ) {}

  static new(shape: BarrelShape, asked: Pinned<Vec<Asked>>): WaitingBarrel {
    const x = pinned(vecOf(filled(shape.canWait.length, true)));
    const waitingCount = shape.canWait.length;
    const canWait = shape.canWait;
    const all = shape.exports.all();
    const map = pinned(HashMap.default2<SemaAtom, u32, typeof OfU32>(OfU32));
    for (const [k, v] of all) map.insert(k, v);
    return new WaitingBarrel(
      /* sites */ canWait.moved(),
      /* isWaiting */ x.moved(),
      waitingCount,
      /* siteOfExport */ map.moved(),
      asked.moved(),
    );
  }

  wake(this: Pinned<WaitingBarrel>, index: usize, woken: Pinned<Vec<u32>>): void {
    const old = this.isWaiting.room[index];
    this.isWaiting.room[index] = false;
    if (old) {
      this.waitingCount--;
      const target = this.sites.room[index].target;
      if (target !== null) woken.push(target);
    }
  }

  wakeForName(this: Pinned<WaitingBarrel>, name: SemaAtom, woken: Pinned<Vec<u32>>): void {
    const index = this.siteOfExport.lookUp(name);
    if (index !== undefined) {
      this.wake(index, woken);
    }
  }

  wakeAll(this: Pinned<WaitingBarrel>, woken: Pinned<Vec<u32>>): void {
    "use inline";
    const end = this.sites.length;
    for (let index = 0; index < end; index++) this.wake(index, woken);
  }
}

export const enum FileRequestsKind {
  Unparsed,
  Waiting,
  Settled,
}
export type FileRequests =
  | { readonly kind: FileRequestsKind.Unparsed; readonly value: Asked }
  | { readonly kind: FileRequestsKind.Waiting; readonly value: Pinned<WaitingBarrel> }
  | { readonly kind: FileRequestsKind.Settled };

export class BarrelRequests implements Value {
  constructor(readonly files: Inline<Pinned<Vec<FileRequests>>>) {}

  moved(): BarrelRequests {
    return new BarrelRequests(this.files.moved());
  }

  become(this: Pinned<BarrelRequests>, other: BarrelRequests): void {
    this.files.become(other.files);
  }

  static default(): BarrelRequests {
    return new BarrelRequests(new Vec<FileRequests>());
  }

  forgetParsedFile(this: Pinned<BarrelRequests>, file: u32): void {
    const next: FileRequests = { kind: FileRequestsKind.Unparsed, value: { kind: AskedKind.All } };
    if (file >= this.files.length) {
      const x = file + 1;
      const vec = (): FileRequests => ({
        kind: FileRequestsKind.Unparsed,
        value: { kind: AskedKind.Names, value: new Vec<u32>() },
      });
      this.files.resizeWith(x, vec);
    }
    this.files.room[file] = next;
  }

  forgetFoldedFile(this: Pinned<BarrelRequests>, file: u32): void {
    if (file >= this.files.length) {
      const x = file + 1;
      const vec = (): FileRequests => ({
        kind: FileRequestsKind.Unparsed,
        value: { kind: AskedKind.Names, value: new Vec<u32>() },
      });
      this.files.resizeWith(x, vec);
    }
    const file2 = this.files.room[file];
    let asked: Asked;
    if (file2.kind === FileRequestsKind.Waiting) {
      const barrel = file2.value;
      const exports = pinned(barrel.siteOfExport.iter<u32, u32>());
      const awake = pinned(new Vec<[u32, u32]>());
      for (let next = exports.next(); next !== null; next = exports.next()) {
        if (!!barrel.isWaiting.room[next[1]]) continue;
        awake.push([next[1], next[0]]);
      }
      sharedSortUnstableByKey(awake.all(), entry => entry[0], u32Cmp);
      const all = awake.all();
      const vec = pinned(new Vec<u32>());
      vec.reserve(all.length);
      for (const item of all) vec.push(item[1]);
      asked = { kind: AskedKind.Names, value: vec };
    } else {
      asked = { kind: AskedKind.All };
    }
    this.files.room[file] = { kind: FileRequestsKind.Unparsed, value: asked } as FileRequests;
  }

  addParsedFile(this: Pinned<BarrelRequests>, file: u32, requests: Pinned<ImportRequests>, load: (a: u32, b: u32) => u32): void {
    const { asked, barrel } = requests;
    if (file >= this.files.length) {
      const x = file + 1;
      const vec = (): FileRequests => ({
        kind: FileRequestsKind.Unparsed,
        value: { kind: AskedKind.Names, value: new Vec<u32>() },
      });
      this.files.resizeWith(x, vec);
    }
    const old = this.files.room[file];
    this.files.room[file] = { kind: FileRequestsKind.Settled } as FileRequests;
    if (old.kind !== FileRequestsKind.Unparsed) unreachable();
    const askedOfFile = old.value;
    const pending = pinned(roomy<[u32, Asked]>(asked.length + 1));
    if (barrel === null) {
      const all = asked.all();
      const count = all.length;
      for (let i = 0; i < count; i++) {
        const asked = all[i];
        pending.push([load(file, i), asked]);
      }
      this.ask(pending, load);
      return;
    }
    const isWaiting = pinned(vecOf(filled(asked.length, false)));
    for (const target of barrel.canWait.all()) {
      const target2 = target.target;
      if (target2 === null) continue;
      isWaiting.room[target2] = true;
    }
    const askeds = asked.all();
    const count = askeds.length;
    const all = isWaiting.all();
    const count2 = Math.min(count, all.length);
    for (let i = 0; i < count2; i++) {
      const asked = askeds[i];
      const isWaiting = all[i];
      if (!isWaiting) pending.push([load(file, i), cloneAsked(asked)]);
    }
    const barrel2 = pinned(WaitingBarrel.new(barrel, asked));
    this.files.room[file] = { kind: FileRequestsKind.Waiting, value: barrel2 } as FileRequests;
    pending.push([file, askedOfFile]);
    this.ask(pending, load);
  }

  ask(this: Pinned<BarrelRequests>, pending: Pinned<Vec<[u32, Asked]>>, load: (a: u32, b: u32) => u32): void {
    const woken = pinned(new Vec<u32>());
    while (pending.length > 0) {
      const [file, asked] = pending.pop();
      if (file >= this.files.length) {
        const x = file + 1;
        const vec = (): FileRequests => ({
          kind: FileRequestsKind.Unparsed,
          value: { kind: AskedKind.Names, value: new Vec<u32>() },
        });
        this.files.resizeWith(x, vec);
      }
      const file2 = this.files.room[file];
      let barrel: Pinned<WaitingBarrel>;
      switch (file2.kind) {
        case FileRequestsKind.Settled:
          continue;
        case FileRequestsKind.Unparsed:
          if (file2.value.kind === AskedKind.All) continue;
          if (file2.value.kind === AskedKind.Names) {
            let collected: Asked = file2.value;
            const collected2 = collected;
            if (collected2.kind === AskedKind.Names && asked.kind === AskedKind.Names) {
              const collected = collected2.value;
              const names = asked.value;
              collected.add(names.all());
            } else {
              collected = { kind: AskedKind.All } as Asked;
              this.files.room[file] = { kind: FileRequestsKind.Unparsed, value: collected } as FileRequests;
            }
            continue;
          }
          unreachable();
        case FileRequestsKind.Waiting:
          barrel = file2.value;
          break;
      }
      if (asked.kind === AskedKind.All) {
        barrel.wakeAll(woken);
      } else {
        const names = asked.value;
        for (const name of names.all()) barrel.wakeForName(name, woken);
      }
      for (const target of woken.drainFrom(0)) pending.push([load(file, target), cloneAsked(barrel.asked.room[target])]);
      if (barrel.waitingCount === 0) this.files.room[file] = { kind: FileRequestsKind.Settled } as FileRequests;
    }
  }
}

export class SymbolSet implements Value {
  constructor(readonly has: Inline<Pinned<Vec<boolean>>>) {}

  become(this: Pinned<SymbolSet>, other: SymbolSet): void {
    this.has.become(other.has);
  }

  static default(): SymbolSet {
    return new SymbolSet(new Vec<boolean>());
  }

  static forSymbolsOf(bound: Pinned<BoundInInArena>): SymbolSet {
    "use inline";
    return new SymbolSet(vecOf(filled(bound.symbols.len(), false)));
  }

  set(this: Pinned<SymbolSet>, symbol: SymbolId, isInside: boolean): void {
    "use inline";
    if (symbol >= this.has.length) this.has.resize(symbol + 1, false);
    this.has.room[symbol] = isInside;
  }

  contains(this: Pinned<SymbolSet>, symbol: SymbolId): boolean {
    return symbol < this.has.length && this.has.room[symbol];
  }
}

export class ImportUses implements Value {
  constructor(
    readonly membersRead: Inline<Pinned<HashMap<SymbolId, Pinned<Vec<SemaAtom>>, typeof OfSymbolId>>>,
    readonly usedOtherwise: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly exported: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly readsOfSites: Inline<Pinned<Vec<Pinned<ObjectReads> | null>>>,
    readonly holders: Inline<Pinned<HashMap<SymbolId, Pinned<HolderUses>, typeof OfSymbolId, Records<HolderUses>>>>,
    readonly mentioned: Inline<Pinned<SymbolSet>>,
  ) {}

  become(this: Pinned<ImportUses>, other: ImportUses): void {
    this.membersRead.become(other.membersRead);
    this.usedOtherwise.become(other.usedOtherwise);
    this.exported.become(other.exported);
    this.readsOfSites.become(other.readsOfSites);
    this.holders.become(other.holders);
    this.mentioned.become(other.mentioned);
  }

  static default(): ImportUses {
    "use inline";
    return new ImportUses(
      /* membersRead */ HashMap.default2(OfSymbolId),
      /* usedOtherwise */ HashSet.default2(OfSymbolId),
      /* exported */ HashSet.default2(OfSymbolId),
      /* readsOfSites */ new Vec<Pinned<ObjectReads> | null>(),
      /* holders */ HashMap.default2_2(OfSymbolId),
      /* mentioned */ SymbolSet.default(),
    );
  }
}

export class HolderUses implements Value {
  constructor(
    readonly reads: Inline<Pinned<ObjectReads>>,
    public isUsedOtherwise: boolean,
  ) {}

  moved(): HolderUses {
    return new HolderUses(this.reads.moved(), this.isUsedOtherwise);
  }

  become(this: Pinned<HolderUses>, other: HolderUses): void {
    this.reads.become(other.reads);
    this.isUsedOtherwise = other.isUsedOtherwise;
  }

  static default(): HolderUses {
    return new HolderUses(ObjectReads.default(), false);
  }
}

export class MemberNames implements Value {
  constructor(
    readonly moduleExports: SemaAtom,
    readonly all: SemaAtom,
    readonly catch_: SemaAtom,
    readonly finally_: SemaAtom,
  ) {}
}

export const enum ExportOriginKind {
  DefinedHere,
  Site,
  NoValue,
}
export type ExportOrigin =
  | { readonly kind: ExportOriginKind.DefinedHere }
  | { readonly kind: ExportOriginKind.Site; readonly value: ImportSiteKind }
  | { readonly kind: ExportOriginKind.NoValue };

export function summarizeRequests(
  context: Pinned<CodeLoadContext>,
  key: LoadKey,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  code: Pinned<LoadedCode>,
): ImportRequests {
  const analysis = code.analyzed.analysis;
  const targetCount = code.targets.length;
  if (analysis.importSites.length === 0 || bound.runtime.evalScopes().length !== 0) {
    const each: Asked = { kind: AskedKind.All };
    return new ImportRequests(vecOf(madeTimes(targetCount, () => cloneAsked(each))), null);
  }
  const mayBeBarrel =
    code.analyzed.sideEffects.kind === DeclaredSideEffectsKind.None &&
    analysis.moduleFormat === ModuleFormat.Esm &&
    key.loader === 0 &&
    !context.isEntryPoint(key);
  const summary = pinned(
    new Summary(
      hir,
      bound,
      analysis,
      new MemberNames(
        /* moduleExports */ context.atoms.intern(letters("module.exports")),
        /* all */ context.atoms.intern(letters("all")),
        /* catch_ */ context.atoms.intern(letters("catch")),
        /* finally_ */ context.atoms.intern(letters("finally")),
      ),
      ImportUses.default(),
      /* runsAllThatIsLoaded */ context.inputs.code.ignoresDeclaredSideEffects,
    ),
  );
  summary.collectUses(mayBeBarrel);
  const asked = pinned(roomy<Asked>(targetCount));
  const waitingSites = pinned(roomy<WaitingSite | null>(analysis.importSites.length));
  const all = code.resolutions.all();
  for (let index = 0; index < all.length; index++) {
    const resolution = all[index];
    let target: u32 | null | undefined;
    matched: {
      switch (resolution.kind) {
        case SiteResolutionKind.Constant: {
          const x = resolution.value;
          switch (x.kind) {
            case CodeResolutionKind.File: {
              const file = x.value;
              if (file.hostModule === null) {
                target = asked.length;
                break matched;
              }
              target = undefined;
              break matched;
            }
            case CodeResolutionKind.NotFound:
              target = null;
              break matched;
            case CodeResolutionKind.HostModule:
            case CodeResolutionKind.External:
            case CodeResolutionKind.Erased:
              target = undefined;
              break matched;
          }
          unreachable();
        }
        case SiteResolutionKind.Computed:
          target = undefined;
          break;
      }
    }
    waitingSites.push(target !== undefined ? new WaitingSite(index >>> 0, target) : null);
    const siteResolution = resolution as SiteResolution;
    let file: CodeFile | null;
    let candidates: Lasting<ComputedCandidate[]>;
    if (siteResolution.kind === SiteResolutionKind.Constant) {
      const resolution = siteResolution.value;
      file = fileOf(resolution);
      candidates = [];
    } else {
      const resolution = siteResolution.value;
      file = null;
      candidates = candidatesOf(resolution);
    }
    const codeFiles: Lasting<CodeFile[]> = file !== null ? [file] : [];
    let count = 0;
    for (const codeFile of codeFiles) count++;
    for (const candidate of candidates) {
      if (fileOfCandidate(candidate) === null) continue;
      count++;
    }
    if (count > 0) {
      const resolver = context.resolver;
      const siteResolution = resolution as SiteResolution;
      let file: CodeFile | null;
      let candidates: Lasting<ComputedCandidate[]>;
      if (siteResolution.kind === SiteResolutionKind.Constant) {
        const resolution = siteResolution.value;
        file = fileOf(resolution);
        candidates = [];
      } else {
        const resolution = siteResolution.value;
        file = null;
        candidates = candidatesOf(resolution);
      }
      const codeFiles: Lasting<CodeFile[]> = file !== null ? [file] : [];
      let found: boolean = false;
      outer2: {
        for (const codeFile of codeFiles) {
          if (resolverIsFoundWithSideEffects(resolver, codeFile.path)) {
            found = true;
            break outer2;
          }
        }
        for (const candidate of candidates) {
          const file = fileOfCandidate(candidate);
          if (file === null) continue;
          if (resolverIsFoundWithSideEffects(resolver, file.path)) {
            found = true;
            break outer2;
          }
        }
      }
      const askedBySite: Asked = found ? { kind: AskedKind.All } : summary.askedBy(index);
      for (let i = 0; i < count; i++) asked.push(cloneAsked(askedBySite));
    }
  }
  const each: Asked = { kind: AskedKind.All };
  asked.resizeWith(targetCount, () => cloneAsked(each));
  return new ImportRequests(asked.moved(), mayBeBarrel ? summary.findBarrelShape(waitingSites.all()) : null);
}

export function eraseWaitingSites(code: Pinned<LoadedCode>, loadedTargets: Pinned<Vec<u32>>, waiting: Lasting<WaitingSite[]>): void {
  for (const it of waiting) {
    code.resolutions.room[it.site] = { kind: SiteResolutionKind.Constant, value: { kind: CodeResolutionKind.Erased } } as SiteResolution;
  }
  let isKept = mappedList<u32, boolean>(loadedTargets.all(), item => item !== NOT_LOADED).all();
  code.targets.retain(given => {
    const left = isKept;
    if (left.length > 0) isKept = subarray(left, 1);
    return left.length > 0 ? left[0] : true;
  });
  loadedTargets.retain(given => given !== NOT_LOADED);
  code.indexTargetsBySpecifier();
}

export function eraseImportsNotFollowed(code: Pinned<LoadedCode>, loadedTargets: Pinned<Vec<u32>>): void {
  let nextTarget: usize = 0;
  const all = code.resolutions.all();
  for (let i = 0; i < all.length; i++) {
    const x = nextTarget;
    const x2 = nextTarget;
    const item = all[i];
    let file: CodeFile | null;
    let candidates: Lasting<ComputedCandidate[]>;
    if (item.kind === SiteResolutionKind.Constant) {
      const resolution = item.value;
      file = fileOf(resolution);
      candidates = [];
    } else {
      const resolution = item.value;
      file = null;
      candidates = candidatesOf(resolution);
    }
    const codeFiles: Lasting<CodeFile[]> = file !== null ? [file] : [];
    let count = 0;
    for (const codeFile of codeFiles) count++;
    for (const candidate of candidates) {
      if (fileOfCandidate(candidate) === null) continue;
      count++;
    }
    const to = x2 + count;
    nextTarget = to;
    const pair: [usize, usize] = [x, to];
    if (subarray(loadedTargets.room, pair[0], pair[1]).includes(NOT_LOADED)) {
      all[i] = { kind: SiteResolutionKind.Constant, value: { kind: CodeResolutionKind.Erased } } as SiteResolution;
      loadedTargets.room.fill(NOT_LOADED, x, to);
    }
  }
  code.implied.retain(given => {
    const hasFile = given.kind === CodeResolutionKind.File;
    nextTarget += bitOf(hasFile);
    return !hasFile || loadedTargets.room[nextTarget - 1] !== NOT_LOADED;
  });
  let isKept = mappedList<u32, boolean>(loadedTargets.all(), item => item !== NOT_LOADED).all();
  code.targets.retain(given => {
    const left = isKept;
    if (left.length > 0) isKept = subarray(left, 1);
    return left.length > 0 ? left[0] : true;
  });
  loadedTargets.retain(given => given !== NOT_LOADED);
  code.indexTargetsBySpecifier();
}
