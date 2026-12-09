"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, roomy, searchBy } from "../../../rust/vec.ts";
import { int, subarray } from "dough";
import type { ModuleRef } from "./plan.ts";
import { SiteForm, siteForm } from "./requests.ts";
import { u32Cmp } from "../../common/answers.ts";
import { ownCmp2 } from "../../common/traits.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import type { ImportSiteKind } from "../../sema/import-sites.ts";
import type { FileId } from "../../sema/program.ts";
import { CodeFailure } from "../../sema/resolve/code.ts";
import { sharedSortUnstableByKey } from "../../sema/util.ts";

export function equalsSitePart(sitePart: SitePart, sitePart2: SitePart): boolean {
  switch (sitePart.kind) {
    case SitePartKind.Specifier:
      return sitePart2.kind === SitePartKind.Specifier;
    case SitePartKind.Name:
      return sitePart2.kind === SitePartKind.Name && sitePart.value === sitePart2.value;
  }
}

export function withReasonOfModuleFailureKind(moduleFailureKind: ModuleFailureKind, value: CodeFailure): ModuleFailureKind {
  switch (moduleFailureKind.kind) {
    case ModuleFailureKindTag.Unresolved:
      return { kind: ModuleFailureKindTag.Unresolved, specifier: moduleFailureKind.specifier, reason: value };
    case ModuleFailureKindTag.UnresolvedAtLoad:
      return { kind: ModuleFailureKindTag.UnresolvedAtLoad, specifier: moduleFailureKind.specifier, reason: value };
    default:
      unreachable();
  }
}

export type ModuleFailureId = u32;

export const enum FailureEffect {
  StopsBuild,
  ThrowsAtSite,
}

export class ModuleFailure implements Value {
  constructor(
    public kind: ModuleFailureKind,
    public importer: FileId,
    readonly site: ImportSiteKind,
    readonly start: u32,
    readonly end: u32,
  ) {}

  copy(): ModuleFailure {
    return new ModuleFailure(this.kind, this.importer, this.site, this.start, this.end);
  }

  exporter(this: Pinned<ModuleFailure>): ModuleRef | null {
    const kind = this.kind;
    switch (kind.kind) {
      case ModuleFailureKindTag.ExportNotFound:
        return kind.exporter;
      case ModuleFailureKindTag.ExportAmbiguous:
        return kind.exporter;
      case ModuleFailureKindTag.ExportMayBeAbsent:
        return kind.exporter;
      case ModuleFailureKindTag.Unresolved:
      case ModuleFailureKindTag.UnresolvedAtLoad:
      case ModuleFailureKindTag.NotAProgram:
        return null;
    }
  }

  isRefusalOfCompiler(this: Pinned<ModuleFailure>): boolean {
    "use inline";
    const kind = this.kind;
    if (kind.kind === ModuleFailureKindTag.Unresolved && kind.reason === CodeFailure.QueryString) return true;
    return false;
  }

  effect(this: Pinned<ModuleFailure>): FailureEffect {
    const kind = this.kind;
    switch (kind.kind) {
      case ModuleFailureKindTag.Unresolved:
        if (this.isRefusalOfCompiler()) return FailureEffect.StopsBuild;
        if (siteForm(this.site) === SiteForm.Declaration) return FailureEffect.StopsBuild;
        return FailureEffect.ThrowsAtSite;
      case ModuleFailureKindTag.NotAProgram:
        if (kind.isLoadedAtStart) return FailureEffect.StopsBuild;
        if (!(kind.isLoadedAtStart as boolean)) return FailureEffect.ThrowsAtSite;
        unreachable();
      case ModuleFailureKindTag.ExportNotFound:
      case ModuleFailureKindTag.ExportAmbiguous:
        return FailureEffect.StopsBuild;
      case ModuleFailureKindTag.UnresolvedAtLoad:
      case ModuleFailureKindTag.ExportMayBeAbsent:
        return FailureEffect.ThrowsAtSite;
    }
  }
}

export const enum ModuleFailureKindTag {
  Unresolved,
  UnresolvedAtLoad,
  NotAProgram,
  ExportNotFound,
  ExportAmbiguous,
  ExportMayBeAbsent,
}
export type ModuleFailureKind =
  | { readonly kind: ModuleFailureKindTag.Unresolved; readonly specifier: SemaAtom; readonly reason: CodeFailure }
  | { readonly kind: ModuleFailureKindTag.UnresolvedAtLoad; readonly specifier: SemaAtom; readonly reason: CodeFailure }
  | { readonly kind: ModuleFailureKindTag.NotAProgram; readonly isLoadedAtStart: boolean; readonly isSilent: boolean }
  | { readonly kind: ModuleFailureKindTag.ExportNotFound; readonly exporter: ModuleRef; readonly name: SemaAtom }
  | { readonly kind: ModuleFailureKindTag.ExportAmbiguous; readonly exporter: ModuleRef; readonly name: SemaAtom }
  | { readonly kind: ModuleFailureKindTag.ExportMayBeAbsent; readonly exporter: ModuleRef; readonly name: SemaAtom };

function sitePartCmp(self: SitePart, other: SitePart): int {
  "use inline";
  if (self.kind === SitePartKind.Name && other.kind === SitePartKind.Name) {
    const self0 = self.value;
    const arg10 = other.value;
    return orderOf(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

export const enum SitePartKind {
  Specifier,
  Name,
}
export type SitePart = { readonly kind: SitePartKind.Specifier } | { readonly kind: SitePartKind.Name; readonly value: u32 };

export class FailureOrder implements Value {
  constructor(
    readonly site: u32,
    readonly part: SitePart,
  ) {}

  cmp(other: FailureOrder): int {
    "use inline";
    return this.cmp2(other);
  }

  cmp2(other: FailureOrder): int {
    "use inline";
    const cmp = orderOf(this.site, other.site);
    if (cmp === 0) return sitePartCmp(this.part, other.part);
    return cmp;
  }
}

export class PendingFailure implements Value {
  constructor(
    readonly order: FailureOrder,
    readonly failure: Inline<Pinned<ModuleFailure>>,
  ) {}

  copy(): PendingFailure {
    return new PendingFailure(this.order, this.failure.copy());
  }
}

export class WrittenPart implements Value {
  constructor(
    readonly order: FailureOrder,
    readonly site: ImportSiteKind,
    readonly start: u32,
    readonly end: u32,
  ) {}

  static new(site: usize, part: SitePart, kind: ImportSiteKind, range: [u32, u32]): WrittenPart {
    "use inline";
    const site2 = site >>> 0;
    return new WrittenPart(new FailureOrder(site2, part), /* site */ kind, /* start */ range[0], /* end */ range[1]);
  }

  fail(importer: FileId, kind: ModuleFailureKind): Pinned<PendingFailure> {
    "use inline";
    const order = this.order;
    const failure = pinned(new ModuleFailure(kind, importer, this.site, this.start, this.end));
    return new PendingFailure(order, failure.copy());
  }
}

export class NumberedFailures implements Value {
  constructor(
    readonly errors: Pinned<Vec<Pinned<ModuleFailure>>>,
    readonly failures: Pinned<Vec<Pinned<ModuleFailure>>>,
    readonly orders: Pinned<Vec<FailureOrder>>,
    readonly firstFailureByFile: Pinned<Vec<u32>>,
  ) {}

  idOf(importer: FileId, order: FailureOrder): ModuleFailureId {
    const first = subarray(this.firstFailureByFile.room, importer, this.firstFailureByFile.length);
    const from = first[0];
    const to = first[1];
    const position = searchBy(subarray(this.orders.room, from, to), x => x.cmp2(order));
    if (position instanceof ThrownUsize) unreachable();
    return (first[0] + (position >>> 0)) >>> 0;
  }

  intoLists(): [Pinned<Vec<Pinned<ModuleFailure>>>, Pinned<Vec<Pinned<ModuleFailure>>>] {
    return [this.errors, this.failures];
  }
}

export function numberFailures(fileCount: usize, pending: Pinned<Vec<[FileId, Pinned<Vec<Pinned<PendingFailure>>>]>>): NumberedFailures {
  sharedSortUnstableByKey<[FileId, Pinned<Vec<Pinned<PendingFailure>>>], FileId>(
    pending.all(),
    given => {
      const importer = given[0];
      return importer;
    },
    u32Cmp,
  );
  const numbered = new NumberedFailures(
    /* errors */ new Vec<Pinned<ModuleFailure>>(),
    new Vec<Pinned<ModuleFailure>>(),
    /* orders */ new Vec<FailureOrder>(),
    /* firstFailureByFile */ roomy<u32>(fileCount + 1),
  );
  const all = pending.all();
  for (const [importer, list] of all) {
    sharedSortUnstableByKey(list.all(), pending => pending.order, ownCmp2);
    const firstFailure = numbered.failures.length;
    numbered.firstFailureByFile.resize(importer + 1, firstFailure);
    for (const pending of list.all()) {
      const pending2 = pinned(pending.copy());
      if (pending2.failure.effect() === FailureEffect.StopsBuild) {
        numbered.errors.push(pending2.failure.copy());
      } else {
        numbered.failures.push(pending2.failure.copy());
        numbered.orders.push(pending2.order);
      }
    }
  }
  const failureCount = numbered.failures.length;
  numbered.firstFailureByFile.resize(fileCount + 1, failureCount);
  return numbered;
}

export class ThrownModuleFailureKind {
  constructor(readonly error: ModuleFailureKind) {}
}
