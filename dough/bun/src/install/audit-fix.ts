"use on demand";
"use among threads";
import { Buf, orderOfBytes, trimAscii } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isAsciiLetter, isSame, isText, kept } from "../../rust/bytes.ts";
import { Ref, isSomeAnd, orderOf } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { addAsUtf8 } from "../../rust/highway.ts";
import { anyFrom, positionFrom } from "../../rust/lists.ts";
import { ToRef } from "../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../rust/records.ts";
import { Vec, filled, mappedList, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray, u64 } from "dough";
import type { Expr } from "../ast/expr.ts";
import type { Msg } from "../ast/index.ts";
import { trim } from "../bun-alloc/index.ts";
import { escapeControlCharsFmt_BStr, redactedNpmUrl } from "../bun-core/fmt.ts";
import { release, resultUnwrapOrOom, startTime } from "../bun-core/global.ts";
import { replaceOwned } from "../bun-core/index.ts";
import { Destination, enableColorFor, errGeneric, printStartEndStdout, printTintedTo, printTo } from "../bun-core/output.ts";
import {
  WHITESPACE_CHARS,
  indexOf,
  indexOfCharUsize,
  isNonEmptyField,
  order as stringImmutableOrder,
  split,
} from "../bun-core/string/immutable.ts";
import { DynamicBitSet } from "../collections/bit-set.ts";
import { sortSliceUnstableBy3, sortVecBy, sortVecBy2, sortVecUnstableBy } from "../collections/index-sort.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext22,
  autoHashContextCtxEql_U64,
  autoHashContextCtxHash_U64,
  mapEntryOrDefault2,
} from "../collections/zig-hash-map.ts";
import {
  BEHAVIOR_PEER,
  Dependency,
  DependencyVersion,
  DependencyVersionValueKind,
  NpmInfo,
  behaviorIsBundled,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsWorkspace,
  behaviorWith,
} from "../install-types/resolver-hooks.ts";
import { write } from "./audit-fix/json.ts";
import {
  EditSiteKind,
  OverrideSelector,
  PackageJsonEdit,
  apply,
  newLiteralFor,
  overrideLiteral,
  rootPackageJson,
} from "./audit-fix/package-json-edits.ts";
import { type NpmRange, appliedOverride, effectiveNpmRange } from "./dedupe.ts";
import { ThrownInstallErrorError } from "./error.ts";
import { invalid_package_id } from "./index.ts";
import type { Lockfile } from "./lockfile.ts";
import { type OverrideRule, overrideRuleDep, overrideRuleVersion } from "./lockfile/override-map.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
} from "./lockfile/package.ts";
import { FindResult } from "./npm.ts";
import { logMut } from "./package-manager.ts";
import {
  manifestDiskCacheCtx,
  packageManagerGetCacheDirectory,
  packageManagerGetTemporaryDirectory,
} from "./package-manager/package-manager-directories.ts";
import { enqueueDependencyWithMain } from "./package-manager/package-manager-enqueue.ts";
import {
  DO_SUMMARY,
  ENABLE_FORCE_SAVE_LOCKFILE,
  ENABLE_MANIFEST_CACHE,
  ENABLE_MANIFEST_CACHE_CONTROL,
  LogLevel,
  doSaveLockfile,
  doUpdateToLatest,
  enableExactVersions,
  enableFrozenLockfile,
} from "./package-manager/package-manager-options.ts";
import { PackagesKind, populateManifestCache } from "./package-manager/populate-manifest-cache.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { exitUnlessLockfileMatchesPackageJson as installPruneExitUnlessLockfileMatchesPackageJson } from "./prune.ts";
import { TAG_Npm, TAG_Root, TAG_Workspace } from "./resolution.ts";
import { prettyUpdateRow, rowGlyphs } from "./update-transitive.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { exit } from "../model/core.ts";
import { errorWriter, flush } from "../model/core/output.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import { GenericPath } from "../paths/path.ts";
import { type SemverStringString, SlicedString, builderStringHash, stringSlice } from "../semver/index.ts";
import { Group } from "../semver/intersects.ts";
import { parse, parseIncludingPrerelease } from "../semver/semver-query.ts";
import { Tag, VersionType } from "../semver/version.ts";

export class Advisory implements Value {
  constructor(
    readonly packageName: Bytes,
    readonly vulnerableVersions: Bytes,
    /** What `bun audit --ignore` takes for this advisory: its GHSA id when the url has one, else its numeric id. */
    readonly ignoreToken: Bytes,
  ) {}
}

export class PlannedFix implements Value {
  constructor(
    readonly name: Bytes,
    readonly nameHash: u64,
    readonly from: Bytes,
    readonly to: Bytes,
    readonly toVersion: VersionType<u64>,
    readonly edges: Inline<Pinned<Vec<PlannedEdge>>>,
    readonly downgrade: boolean,
    readonly tooRecent: boolean,
    readonly edits: Inline<Pinned<Records<PackageJsonEdit>>>,
  ) {}

  clone(this: Pinned<PlannedFix>): PlannedFix {
    return new PlannedFix(
      kept(this.name),
      this.nameHash,
      kept(this.from),
      kept(this.to),
      this.toVersion.clone(),
      this.edges.clone(),
      this.downgrade,
      this.tooRecent,
      recordsOver(recordsMade(this.edits.length, i => pinned(this.edits.room[i].clone()))),
    );
  }
}

/** `depId` is only valid against the pre-install lockfile; the differ re-appends an importer's dependency rows, so `parent` is used to find the live row. */
class PlannedEdge implements Value {
  constructor(
    readonly depId: u32,
    readonly parent: u32,
  ) {}
}

export class Blocker implements Value {
  constructor(
    /**
     * The dependent package or the project's package.json file. It's `package.json` when
     * `overrideRule` is set.
     */
    public dependent: Bytes,
    public range: Bytes,
    public bundled: boolean,
    public peer: boolean,
    public latestFixes: boolean,
    /** `OverrideSelector.key` of the `overrides` rule that holds the version. */
    public overrideRule: Bytes | null,
  ) {}

  moved(): Blocker {
    return new Blocker(this.dependent, this.range, this.bundled, this.peer, this.latestFixes, this.overrideRule);
  }

  become(this: Pinned<Blocker>, other: Blocker): void {
    this.dependent = other.dependent;
    this.range = other.range;
    this.bundled = other.bundled;
    this.peer = other.peer;
    this.latestFixes = other.latestFixes;
    this.overrideRule = other.overrideRule;
  }

  equals(this: Pinned<Blocker>, blocker: Pinned<Blocker>): boolean {
    return (
      isSame(this.dependent, blocker.dependent) &&
      isSame(this.range, blocker.range) &&
      this.bundled === blocker.bundled &&
      this.peer === blocker.peer &&
      this.latestFixes === blocker.latestFixes &&
      (this.overrideRule === null || blocker.overrideRule === null
        ? this.overrideRule === null && blocker.overrideRule === null
        : isSame(this.overrideRule, blocker.overrideRule))
    );
  }
}

export class BlockedFix implements Value {
  constructor(
    public name: Bytes,
    public from: Bytes,
    public needs: Bytes,
    public needsIsDowngrade: boolean,
    readonly blockers: Inline<Pinned<Records<Blocker>>>,
  ) {}

  moved(): BlockedFix {
    return new BlockedFix(this.name, this.from, this.needs, this.needsIsDowngrade, this.blockers.moved());
  }

  become(this: Pinned<BlockedFix>, other: BlockedFix): void {
    this.name = other.name;
    this.from = other.from;
    this.needs = other.needs;
    this.needsIsDowngrade = other.needsIsDowngrade;
    this.blockers.become(other.blockers);
  }
}

export class UnfixableFix implements Value {
  constructor(
    public name: Bytes,
    public from: Bytes,
    readonly ignoreTokens: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): UnfixableFix {
    return new UnfixableFix(this.name, this.from, this.ignoreTokens.moved());
  }

  become(this: Pinned<UnfixableFix>, other: UnfixableFix): void {
    this.name = other.name;
    this.from = other.from;
    this.ignoreTokens.become(other.ignoreTokens);
  }
}

export class ManifestUnavailable implements Value {
  constructor(
    readonly name: Bytes,
    readonly from: Bytes,
    /** `404`, the network error name, or `unknown`. */
    readonly error: Bytes,
    readonly detail: Bytes,
  ) {}
}

export class UnmatchedAdvisory implements Value {
  constructor(
    readonly name: Bytes,
    readonly range: Bytes,
  ) {}
}

export class UnauditedRegistry implements Value {
  constructor(
    /** The registry's href without URL credentials or a trailing slash. */
    public registry: Bytes,
    readonly packages: Inline<Pinned<Vec<Bytes>>>,
    /** Status code or error name; empty when unknown. */
    public reason: Bytes,
  ) {}

  moved(): UnauditedRegistry {
    return new UnauditedRegistry(this.registry, this.packages.moved(), this.reason);
  }

  become(this: Pinned<UnauditedRegistry>, other: UnauditedRegistry): void {
    this.registry = other.registry;
    this.packages.become(other.packages);
    this.reason = other.reason;
  }
}

export class FixPlan implements Value {
  constructor(
    readonly fixes: Inline<Pinned<Vec<Pinned<PlannedFix>>>>,
    readonly blocked: Inline<Pinned<Records<BlockedFix>>>,
    readonly unfixable: Inline<Pinned<Records<UnfixableFix>>>,
    readonly manifestUnavailable: Inline<Pinned<Vec<ManifestUnavailable>>>,
    readonly unmatched: Inline<Pinned<Vec<UnmatchedAdvisory>>>,
    readonly unaudited: Inline<Pinned<Records<UnauditedRegistry>>>,
    readonly fixedVulnerabilities: u32,
    readonly remainingVulnerabilities: u32,
    /** Distinct npm package names in the lockfile, i.e. what the audit request covered (before `unaudited` skips). */
    readonly checkedPackages: usize,
    readonly quiet: boolean,
    readonly advisories: AdvisoryIndex,
    readonly expectedGone: Inline<Pinned<Vec<[u64, Bytes]>>>,
  ) {}

  printSections(this: Pinned<FixPlan>): void {
    if (this.quiet) return;
    const glyphs = rowGlyphs();
    if (this.fixes.length !== 0) {
      printTo(Destination.Stdout, `fixing:\n`);
      for (const fix of this.fixes.all()) {
        printTo(Destination.Stdout, "  ");
        prettyUpdateRow(fix.name, fix.from, fix.to, fix.downgrade);
        if (fix.downgrade) {
          printTintedTo(Destination.Stdout, c => ` ${c.d}(downgrade)${c.r}`);
        }
        if (fix.tooRecent) {
          printTintedTo(Destination.Stdout, c => ` ${c.yellow}(newer than --minimum-release-age)${c.r}`);
        }
        printTo(Destination.Stdout, `\n`);
        for (const edit of fix.edits.all()) {
          const p = edit.file;
          printTo(Destination.Stdout, `    ${formatted(f => escapeControlCharsFmt_BStr(p, f))}`);
          const site = edit.site;
          switch (site.kind) {
            case EditSiteKind.Dependencies:
              break;
            case EditSiteKind.Catalog: {
              const catalog = site.value;
              if (catalog.length === 0 || isText(catalog, "default")) {
                printTo(Destination.Stdout, " (catalog)");
              } else {
                const p02 = catalog;
                printTo(Destination.Stdout, ` (catalog ${formatted(f => escapeControlCharsFmt_BStr(p02, f))})`);
              }
              break;
            }
            case EditSiteKind.Override: {
              const selector = site.value;
              if (selector.isBare()) {
                printTo(Destination.Stdout, " (overrides)");
                break;
              }
              const siteSelector = site.value;
              const p02 = siteSelector.key(edit.key);
              printTo(Destination.Stdout, ` (overrides ${formatted(f => escapeControlCharsFmt_BStr(p02, f))})`);
              break;
            }
          }
          const p02 = edit.oldLiteral;
          const p2 = edit.newLiteral;
          const glyphsP = glyphs.arrow;
          printTintedTo(
            Destination.Stdout,
            c =>
              `: ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p02, f))} ${glyphsP}${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}\n`,
          );
        }
      }
      printTo(Destination.Stdout, `\n`);
    }
    if (this.blocked.length !== 0) {
      printTo(Destination.Stdout, `blocked by a dependent's range:\n`);
      for (const item of this.blocked.all()) {
        const p = item.needsIsDowngrade ? glyphs.down : glyphs.up;
        const p2 = item.name;
        const p3 = item.from;
        const p4 = item.needs;
        const glyphsP = glyphs.arrow;
        printTintedTo(
          Destination.Stdout,
          c =>
            `  ${p} ${c.b}${formatted(f => escapeControlCharsFmt_BStr(p2, f))}${c.r} ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p3, f))} ${glyphsP}${c.r} ${c.b}${formatted(f => escapeControlCharsFmt_BStr(p4, f))}${c.r}`,
        );
        if (item.needsIsDowngrade) {
          printTintedTo(Destination.Stdout, c => ` ${c.d}(downgrade)${c.r}`);
        }
        printTo(Destination.Stdout, `\n`);
        for (const blocker of item.blockers.all()) {
          const p02 = blocker.dependent;
          const p12 = blocker.bundled ? "bundles" : blocker.overrideRule !== null ? "overrides" : "depends on";
          const p22 = item.name;
          const p32 = blocker.range;
          printTo(
            Destination.Stdout,
            `    ${formatted(f => escapeControlCharsFmt_BStr(p02, f))} ${p12} ${formatted(f => escapeControlCharsFmt_BStr(p22, f))}@${formatted(f => escapeControlCharsFmt_BStr(p32, f))}`,
          );
          const rule = blocker.overrideRule;
          if (rule !== null && !isSame(rule, item.name)) {
            const p03 = rule;
            printTo(Destination.Stdout, ` (${formatted(f => escapeControlCharsFmt_BStr(p03, f))})`);
          } else if (rule === null && blocker.peer) {
            printTintedTo(Destination.Stdout, c => ` ${c.d}(peer)${c.r}`);
          }
          printTo(Destination.Stdout, `\n`);
        }
        if (item.blockers.all().some(x => x.latestFixes)) {
          printTintedTo(Destination.Stdout, c => `    ${c.cyan}bun audit fix --latest${c.r}\n`);
        }
      }
      printTo(Destination.Stdout, `\n`);
    }
    if (this.unfixable.length !== 0) {
      printTo(Destination.Stdout, `no published version fixes:\n`);
      const allTokens = pinned(new Vec<Bytes>());
      for (const item of this.unfixable.all()) {
        const p = item.name;
        const p2 = item.from;
        printTintedTo(
          Destination.Stdout,
          c => `  ${formatted(f => escapeControlCharsFmt_BStr(p, f))}@${formatted(f => escapeControlCharsFmt_BStr(p2, f))}  ${c.d}`,
        );
        printTokens(item.ignoreTokens.all());
        printTintedTo(Destination.Stdout, c => `${c.r}\n`);
        for (const token of item.ignoreTokens.all()) if (!allTokens.all().some(other => isSame(other, token))) allTokens.push(kept(token));
      }
      printTintedTo(Destination.Stdout, c => `    ${c.cyan}bun audit fix`);
      for (const token of allTokens.all()) {
        const p = token;
        printTo(Destination.Stdout, ` --ignore ${formatted(f => escapeControlCharsFmt_BStr(p, f))}`);
      }
      printTintedTo(Destination.Stdout, c => `${c.r}\n`);
      printTo(Destination.Stdout, `\n`);
    }
    if (this.unmatched.length !== 0) {
      printTo(Destination.Stdout, `not matched to an installed version:\n`);
      for (const item of this.unmatched.all()) {
        const name = item.name;
        const p = item.range;
        printTo(
          Destination.Stdout,
          `  ${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt_BStr(p, f))}\n`,
        );
      }
      printTo(Destination.Stdout, `\n`);
    }
    flush();
  }

  printChecked(this: Pinned<FixPlan>): void {
    const skipped = skippedPackageCount(this.unaudited.all());
    const checked = Math.max(this.checkedPackages - skipped, 0);
    if (skipped > 0) {
      printTintedTo(Destination.Stdout, c => ` ${c.d}(checked ${checked}, ${skipped} skipped)${c.r}`);
      return;
    }
    printTintedTo(Destination.Stdout, c => ` ${c.d}(checked ${checked})${c.r}`);
  }

  printSummaryLines(this: Pinned<FixPlan>, dryRun: boolean, fixed: u32, remaining: u32): void {
    if (this.fixes.length === 0) {
      const total = (fixed + remaining) >>> 0;
      const p = vulnWord(total);
      printTintedTo(Destination.Stdout, c => `Fixed ${c.b}0${c.r} of ${total} ${p}`);
    } else {
      const all = this.fixes.all();
      const plannedFixs = this.fixes.all();
      const count = Math.min(all.length, plannedFixs.length - 1);
      let count2 = 0;
      for (let i = 0; i < count; i++) {
        const a = all[i];
        const b = plannedFixs[1 + i];
        if (isSame(a.name, b.name)) continue;
        count2++;
      }
      const packages = count2 + 1;
      if (dryRun) {
        printTintedTo(Destination.Stdout, c => `Would fix ${c.b}${fixed}${c.r}`);
      } else if (fixed > 0) {
        printTintedTo(Destination.Stdout, c => `Fixed ${c.green}${fixed}${c.r}`);
      } else if (enableColorFor(Destination.Stdout)) {
        printTo(Destination.Stdout, "Fixed \u001b[1m0\u001b[0m");
      } else {
        printTo(Destination.Stdout, "Fixed 0");
      }
      const p = vulnWord(fixed);
      const p2 = pkgWord(packages);
      printTo(Destination.Stdout, ` ${p} in ${packages} ${p2}`);
    }
    this.printChecked();
    printElapsedLine();
    if (remaining > 0) {
      const p = vulnWord(remaining);
      printTintedTo(Destination.Stdout, c => `${c.red}${remaining}${c.r} ${p} remaining\n`);
    }
  }

  finishPlanned(this: Pinned<FixPlan>, json: boolean, dryRun: boolean): u32 {
    if (json) write(this, null, dryRun);
    else if (!this.quiet) this.printSummaryLines(dryRun, this.fixedVulnerabilities, this.remainingVulnerabilities);
    flush();
    return bitOf(this.remainingVulnerabilities > 0);
  }

  finishInstalled(this: Pinned<FixPlan>, lockfile: Lockfile, installedAdvisories: Lasting<Advisory[]>, json: boolean): u32 {
    const outcome = this.outcome(lockfile, installedAdvisories);
    if (json) {
      write(this, outcome, false);
    } else if (!this.quiet) {
      if (outcome.stillVulnerable.length !== 0) {
        printTo(Destination.Stdout, `vulnerable after install:\n`);
        for (const item of outcome.stillVulnerable.all()) {
          const p = item.name;
          const p2 = item.version;
          printTintedTo(
            Destination.Stdout,
            c => `  ${formatted(f => escapeControlCharsFmt_BStr(p, f))}@${formatted(f => escapeControlCharsFmt_BStr(p2, f))}  ${c.d}`,
          );
          printTokens(item.advisories.all());
          printTintedTo(Destination.Stdout, c => `${c.r}\n`);
        }
        printTo(Destination.Stdout, `\n`);
      }
      this.printSummaryLines(false, outcome.fixedVulnerabilities, outcome.remainingVulnerabilities);
    }
    flush();
    return bitOf(outcome.remainingVulnerabilities > 0);
  }

  outcome(this: Pinned<FixPlan>, lockfile: Lockfile, installedAdvisories: Lasting<Advisory[]>): FixOutcome {
    const buf = lockfile.buffers.stringBytes.bytes();
    const names = multiArrayListItemsName(lockfile.packages);
    const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
    const res = multiArrayListItemsResolution(lockfile.packages);
    const planned = this.advisories;
    const installed = resultUnwrapOrOom(AdvisoryIndex.build(installedAdvisories));
    const planRemaining = resultUnwrapOrOom<Pinned<DynamicBitSet>>(planned.matchedBeforeInstall.clone());
    planRemaining.toggleAll();
    const all = this.blocked.all();
    const unfixableFixs = this.unfixable.all();
    const manifestUnavailables = this.manifestUnavailable.all();
    const staying = pinned(new Vec<[u64, Bytes]>());
    for (const item of all) staying.push([builderStringHash(item.name), item.from]);
    for (const unfixableFix of unfixableFixs) staying.push([builderStringHash(unfixableFix.name), unfixableFix.from]);
    for (const manifestUnavailable of manifestUnavailables) {
      staying.push([builderStringHash(manifestUnavailable.name), manifestUnavailable.from]);
    }
    const stillVulnerable = pinned(new Records<StillVulnerable>());
    const end = res.length;
    for (let pkgId = 0; pkgId < end; pkgId++) {
      if (res[pkgId].tag !== TAG_Npm) continue;
      const nameHash = nameHashes[pkgId];
      const version = res[pkgId].npm().version;
      const list = planned.byName.get(nameHash, autoHashContextCtxHash_U64, autoHashContextCtxEql_U64);
      if (list !== null) {
        for (const item of list.all()) if (planned.matches(item, version, buf)) planRemaining.set(item);
      }
      const installedList = installed.byName.get(nameHash, autoHashContextCtxHash_U64, autoHashContextCtxEql_U64);
      if (installedList === null) continue;
      const all = installedList.all();
      const advisories = pinned(new Vec<Bytes>());
      for (const item of all) {
        if (!installed.matches(item, version, buf)) continue;
        advisories.push(kept(installedAdvisories[item].ignoreToken));
      }
      if (advisories.length === 0) continue;
      sortVecUnstableBy(advisories, (a, b) => orderOfBytes(a, b));
      advisories.dedup((x, y) => isSame(x, y));
      const ver = fmtVersion(version, buf);
      const plannedGone = this.expectedGone.all().some(([hash, from]) => {
        return hash === nameHash && isSame(from, ver);
      });
      const reportedStaying = staying.all().some(x => x[0] === nameHash && isSame(x[1], ver));
      if (plannedGone || !reportedStaying)
        stillVulnerable.push(new StillVulnerable(kept(stringSlice(names[pkgId], buf)), ver, advisories.moved()));
    }
    sortVecBy2(stillVulnerable, (a: Pinned<StillVulnerable>, b: Pinned<StillVulnerable>): int =>
      orderNameFrom(a.name, a.version, b.name, b.version),
    );
    stillVulnerable.dedupAt((i, k) => {
      const a = stillVulnerable.room[i];
      const b = stillVulnerable.room[k];
      return isSame(a.name, b.name) && isSame(a.version, b.version);
    });
    return new FixOutcome(
      ((planRemaining.bitLength >>> 0) - (planRemaining.count() >>> 0)) >>> 0,
      installedAdvisories.length,
      stillVulnerable,
    );
  }
}

class AdvisoryIndex implements Value {
  constructor(
    readonly rangeBuf: Pinned<Buf>,
    readonly spans: Pinned<Vec<[usize, usize]>>,
    readonly groups: Pinned<Vec<Pinned<Group> | null>>,
    readonly byName: Pinned<HashMap<u64, Pinned<Vec<usize>>, AutoHashContext, typeof OfAutoHashContext22>>,
    readonly matchedBeforeInstall: Pinned<DynamicBitSet>,
  ) {}

  static build(advisories: Lasting<Advisory[]>): AdvisoryIndex {
    const rangeBuf = pinned(new Buf());
    const spans = pinned(roomy<[usize, usize]>(advisories.length));
    for (const advisory of advisories) {
      const range = advisory.vulnerableVersions.length === 0 ? letters("*") : advisory.vulnerableVersions;
      spans.push([rangeBuf.length, range.length]);
      rangeBuf.add(range);
    }
    const all = spans.all();
    const groups = pinned(new Vec<Pinned<Group> | null>());
    groups.reserve(all.length);
    for (const [start, len] of all) {
      const input = cut(rangeBuf.room, start, start + len);
      const includingPrerelease = pinned(parseIncludingPrerelease(input, SlicedString.init(rangeBuf.bytes(), input)));
      groups.push(!includingPrerelease.isEmpty() ? includingPrerelease : null);
    }
    const byName = pinned(HashMap.new<u64, Pinned<Vec<usize>>, typeof OfAutoHashContext22>(OfAutoHashContext22));
    for (let i = 0; i < advisories.length; i++) {
      const advisory = advisories[i];
      mapEntryOrDefault2<u64, usize, typeof OfAutoHashContext22>(
        byName.entry(builderStringHash(advisory.packageName), autoHashContextCtxEql_U64),
      ).push(i);
    }
    return new AdvisoryIndex(rangeBuf, spans, groups, byName, /* matchedBeforeInstall */ DynamicBitSet.initEmpty(advisories.length));
  }

  range(i: usize): Bytes {
    "use inline";
    const [start, len] = this.spans.room[i];
    return cut(this.rangeBuf.room, start, start + len);
  }

  matches(i: usize, version: VersionType<u64>, versionBuf: Bytes): boolean {
    const group = this.groups.room[i];
    return group !== null && group.satisfiesIncludingPrerelease(version, this.rangeBuf.bytes(), versionBuf);
  }
}

export class StillVulnerable implements Value {
  constructor(
    public name: Bytes,
    public version: Bytes,
    readonly advisories: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): StillVulnerable {
    return new StillVulnerable(this.name, this.version, this.advisories.moved());
  }

  become(this: Pinned<StillVulnerable>, other: StillVulnerable): void {
    this.name = other.name;
    this.version = other.version;
    this.advisories.become(other.advisories);
  }
}

export class FixOutcome implements Value {
  constructor(
    readonly fixedVulnerabilities: u32,
    readonly remainingVulnerabilities: u32,
    readonly stillVulnerable: Pinned<Records<StillVulnerable>>,
  ) {}
}

class Edge implements Value {
  constructor(
    public depId: u32,
    public parent: u32,
    /** The range after overrides and catalogs are applied. `null` unless that's an npm range. */
    public range: Pinned<NpmRange> | null,
    /** The override's value, or else the dependent's specifier. Shown when `range` is `null`. */
    public literal: Bytes,
    public dependent: Bytes,
    public overrideRule: Bytes | null,
    public bundled: boolean,
    public peer: boolean,
    public latestFixes: boolean,
    public pin: Pinned<PackageJsonEdit> | null,
  ) {}

  moved(): Edge {
    return new Edge(
      this.depId,
      this.parent,
      this.range,
      this.literal,
      this.dependent,
      this.overrideRule,
      this.bundled,
      this.peer,
      this.latestFixes,
      this.pin,
    );
  }

  become(this: Pinned<Edge>, other: Edge): void {
    this.depId = other.depId;
    this.parent = other.parent;
    this.range = other.range;
    this.literal = other.literal;
    this.dependent = other.dependent;
    this.overrideRule = other.overrideRule;
    this.bundled = other.bundled;
    this.peer = other.peer;
    this.latestFixes = other.latestFixes;
    this.pin = other.pin;
  }
}

class Target implements Value {
  constructor(
    readonly candidate: usize,
    readonly edit: boolean,
  ) {}

  withCandidate(value: usize): Target {
    "use inline";
    return new Target(value, this.edit);
  }
}

class Instance implements Value {
  constructor(
    public pkgId: u32,
    public name: Bytes,
    public nameHash: u64,
    public from: Bytes,
    public current: VersionType<u64>,
    readonly advisories: Inline<Pinned<Vec<usize>>>,
    readonly edges: Inline<Pinned<Records<Edge>>>,
  ) {}

  moved(): Instance {
    return new Instance(this.pkgId, this.name, this.nameHash, this.from, this.current, this.advisories.moved(), this.edges.moved());
  }

  become(this: Pinned<Instance>, other: Instance): void {
    this.pkgId = other.pkgId;
    this.name = other.name;
    this.nameHash = other.nameHash;
    this.from = other.from;
    this.current = other.current;
    this.advisories.become(other.advisories);
    this.edges.become(other.edges);
  }
}

class Candidate implements Value {
  constructor(
    public version: VersionType<u64>,
    public index: usize,
    public downgrade: boolean,
  ) {}

  moved(): Candidate {
    return new Candidate(this.version, this.index, this.downgrade);
  }

  become(this: Pinned<Candidate>, other: Candidate): void {
    this.version = other.version;
    this.index = other.index;
    this.downgrade = other.downgrade;
  }
}

function fmtVersion(version: VersionType<u64>, buf: Bytes): Bytes {
  "use inline";
  const out = pinned(new Buf());
  out.addText(formatted(f => version.fmt(buf).fmt(f)));
  return out.bytes();
}

export function vulnWord(n: u32): string {
  "use inline";
  if (n === 1) return "vulnerability";
  return "vulnerabilities";
}

function pkgWord(n: usize): string {
  "use inline";
  if (n === 1) return "package";
  return "packages";
}

function orderNameFrom(aName: Bytes, aFrom: Bytes, bName: Bytes, bFrom: Bytes): int {
  "use inline";
  const order = stringImmutableOrder(aName, bName);
  return order !== 0 ? order : stringImmutableOrder(aFrom, bFrom);
}

function printElapsedLine(): void {
  printTo(Destination.Stdout, " ");
  printStartEndStdout(startTime(), nanoTimestamp());
  printTo(Destination.Stdout, `\n`);
}

function printTokens(tokens: Lasting<Bytes[]>): void {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const token2 = token;
    const p = i > 0 ? ", " : "";
    printTo(Destination.Stdout, `${p}${formatted(f => escapeControlCharsFmt_BStr(token2, f))}`);
  }
}

export function exitUnlessLockfileMatchesPackageJson(manager: PackageManager): true | ThrownInstallErrorError {
  "use inline";
  const outcome = installPruneExitUnlessLockfileMatchesPackageJson(manager, "fix");
  if (outcome instanceof ThrownInstallErrorError) return outcome;
  return true;
}

export function exitUnlessLockfileWritable(manager: PackageManager): void {
  if (manager.options.dryRun || doSaveLockfile(manager.options.do_)) return;
  if (manager.options.logLevel !== LogLevel.Silent) {
    flush();
    if (enableFrozenLockfile(manager.options.enable)) {
      errGeneric("bun audit fix needs to write bun.lock, but the lockfile is frozen");
      printTintedTo(
        Destination.Stderr,
        c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun audit fix' without --frozen-lockfile / --production\n`,
      );
    } else {
      errGeneric("bun audit fix needs to write bun.lock, but saving the lockfile is disabled");
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun audit fix' without --no-save\n`);
    }
    flush();
  }
  exit(1);
}

function skippedPackageCount(groups: Lasting<UnauditedRegistry[]>): usize {
  "use inline";
  let sum: usize = 0;
  for (const group of groups) sum += group.packages.length;
  return sum;
}

export function printUnaudited(groups: Lasting<UnauditedRegistry[]>): void {
  if (groups.length === 0) return;
  flush();
  for (const group of groups) {
    const packages = pinned(new Buf());
    const all = group.packages.all();
    for (let i = 0; i < all.length; i++) {
      const package_ = all[i];
      if (i > 0) packages.addShort(0x202cn, 2);
      packages.add(package_);
    }
    if (group.reason.length === 0) {
      const p = redactedNpmUrl(group.registry);
      const p2 = packages.bytes();
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} ${displayed(p)} did not answer the audit request; skipped ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}\n`,
      );
      flush();
    } else {
      const p = redactedNpmUrl(group.registry);
      const p2 = group.reason;
      const p3 = packages.bytes();
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} ${displayed(p)} did not answer the audit request (${formatted(f => escapeControlCharsFmt_BStr(p2, f))}); skipped ${formatted(f => escapeControlCharsFmt_BStr(p3, f))}\n`,
      );
      flush();
    }
  }
  flush();
}

function importerFile(lockfile: Lockfile, parent: u32): Bytes | null {
  const buf = lockfile.buffers.stringBytes.bytes();
  const parentRes = multiArrayListItemsResolution(lockfile.packages)[parent];
  if (parentRes.tag === TAG_Root) return letters("package.json");
  if (parentRes.tag === TAG_Workspace) {
    const dir = stringSlice(parentRes.workspace(), buf);
    const file = pinned(GenericPath.fromParts([dir, letters("package.json")]).intoPortable());
    return kept(file.asSlice());
  }
  return null;
}

function dependentLabel(lockfile: Lockfile, parent: u32): Bytes {
  if (parent === invalid_package_id) return letters("package.json");
  const file = importerFile(lockfile, parent);
  if (file !== null) return file;
  const buf = lockfile.buffers.stringBytes.bytes();
  const name = stringSlice(multiArrayListItemsName(lockfile.packages)[parent], buf);
  const res = multiArrayListItemsResolution(lockfile.packages)[parent];
  if (res.tag !== TAG_Npm) return kept(name);
  const label = pinned(new Buf());
  const formatter = new Formatter();
  res.npm().version.fmt(buf).fmt(formatter);
  addAsUtf8(label, name);
  label.push(64);
  label.addText(formatter.text);
  return label.bytes();
}

function withoutAnsi(text: Bytes): Buf {
  const plain = pinned(new Buf(text.length));
  let rest = text;
  for (;;) {
    const i = indexOfCharUsize(rest, 27);
    if (i === null) break;
    plain.add(cut(rest, 0, i));
    rest = cut(rest, i + 1);
    const end = positionFrom(0, rest.length, i2 => isAsciiLetter(rest[i2]));
    rest = end !== null ? cut(rest, end + 1) : NOTHING;
  }
  plain.add(rest);
  return plain.moved();
}

/** Matches `GET <registry>/<name> - 404` (name may be `%2f`-encoded) or `<Err> downloading package manifest <name>`. */
function mentionsPackage(plain: Bytes, name: Bytes, encoded: Bytes): boolean {
  const all: Lasting<Bytes[]> = [encoded, name];
  for (const needle of all) {
    let start: usize = 0;
    for (;;) {
      const i = indexOf(cut(plain, start), needle);
      if (i === null) break;
      const at = start + i;
      const end = at + needle.length;
      if (at > 0) {
        const item = plain[at - 1];
        if ((item === 47 || item === 32) && (end >= plain.length || plain[end] === ch(" "))) return true;
      }
      start = at + 1;
    }
  }
  return false;
}

function takeManifestError(msgs: Pinned<Vec<Msg>>, name: Bytes): [Bytes, Bytes] {
  const encoded = pinned(replaceOwned(name, letters("/"), letters("%2f")));
  const end = msgs.length;
  for (let i = 0; i < end; i++) {
    const plain = pinned(withoutAnsi(trimAscii(cowDeref_U8s(msgs.room[i].data.text))));
    if (!mentionsPackage(plain.bytes(), name, encoded.bytes())) continue;
    msgs.remove(i);
    const iterator = split(plain.bytes(), letters(" "));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!isNonEmptyField(next)) continue;
      all.push(next);
    }
    let tokens = all.all();
    const left = tokens;
    if (left.length > 0) tokens = subarray(left, 1);
    const first = left.length > 0 ? left[0] : letters("unknown");
    let error: Bytes;
    done: {
      if (0 < tokens.length) {
        const last = tokens[tokens.length - 1 - 0];
        if (last.every(x => isAsciiDigit(x))) {
          error = last;
          break done;
        }
      }
      error = first;
    }
    return [kept(error), plain.bytes()];
  }
  return [letters("unknown"), letters("manifest not fetched")];
}

function printManifestUnavailable(manager: PackageManager, items: Lasting<ManifestUnavailable[]>): void {
  const log = logMut(manager);
  if (manager.options.logLevel === LogLevel.Silent) {
    log.reset();
    return;
  }
  flush();
  for (const item of items) {
    const p = item.name;
    const p2 = item.from;
    const p3 = item.detail;
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.yellow}warn${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))}@${formatted(f => escapeControlCharsFmt_BStr(p2, f))} was not checked for updates: ${formatted(f => escapeControlCharsFmt_BStr(p3, f))}\n`,
    );
    flush();
  }
  if (log.msgs.length !== 0) log.print(errorWriter());
  log.reset();
  flush();
}

/**
 * Returns the entry whose rewrite would move this dependency: an exact pin, or with `latest`, any
 * npm range.
 */
function pinFor(
  lockfile: Lockfile,
  rootJson: Expr | null,
  dep: Pinned<Dependency>,
  parent: u32,
  rule: OverrideRule | null,
  latest: boolean,
): Pinned<PackageJsonEdit> | null {
  if (behaviorIsBundled(dep.behavior) || behaviorIsWorkspace(dep.behavior)) return null;
  const buf = lockfile.buffers.stringBytes.bytes();
  // The name to edit under comes from what declares the version: the rule, else the dependency.
  let holder: Pinned<Dependency>;
  if (rule !== null) {
    holder = overrideRuleDep(rule);
  } else {
    if (parent === invalid_package_id) return null;
    const tag = multiArrayListItemsResolution(lockfile.packages)[parent].tag;
    if (!(tag === TAG_Root || tag === TAG_Workspace)) return null;
    holder = dep;
  }
  const name = stringSlice(holder.name, buf);
  const version = holder.version;
  const x = version.value;
  if (x.kind === DependencyVersionValueKind.Catalog) {
    const catalog = x.value;
    const catalogName = stringSlice(catalog, buf);
    const entry = lockfile.catalogs.find(buf, catalogName, name);
    if (entry === null) return null;
    const range = entry.version.tryNpm();
    if (range === null) return null;
    if (!latest && range.version.getExactVersion() === null) return null;
    return new PackageJsonEdit(
      /* owner */ 0,
      /* file */ letters("package.json"),
      { kind: EditSiteKind.Catalog, value: kept(catalogName) },
      /* key */ kept(name),
      kept(stringSlice(entry.version.literal, buf)),
      /* newLiteral */ NOTHING,
    );
  }
  if (x.kind === DependencyVersionValueKind.Npm) {
    const npm = x.value;
    if (!latest && npm.version.getExactVersion() === null) return null;
    const literal = stringSlice(version.literal, buf);
    if (rule !== null) {
      const selector = OverrideSelector.fromRule(rule, buf);
      if (rootJson === null) return null;
      const written = overrideLiteral(rootJson, name, selector);
      if (written === null) return null;
      // They differ for a `$ref` in package.json, because bun.lock stores what it
      // resolved to.
      if (!isSame(written, trim(literal, WHITESPACE_CHARS))) return null;
      return new PackageJsonEdit(
        /* owner */ 0,
        /* file */ letters("package.json"),
        { kind: EditSiteKind.Override, value: selector },
        /* key */ kept(name),
        /* oldLiteral */ written,
        /* newLiteral */ NOTHING,
      );
    }
    const file = importerFile(lockfile, parent);
    if (file === null) return null;
    return new PackageJsonEdit(
      /* owner */ parent,
      file,
      { kind: EditSiteKind.Dependencies },
      /* key */ kept(name),
      kept(literal),
      /* newLiteral */ NOTHING,
    );
  }
  return null;
}

export function planFixes(manager: PackageManager, advisories: Lasting<Advisory[]>): Pinned<FixPlan> | ThrownInstallErrorError {
  const latest = doUpdateToLatest(manager.options.do_);
  const exact = enableExactVersions(manager.options.enable);
  const quiet = manager.options.logLevel === LogLevel.Silent;
  const index = AdvisoryIndex.build(advisories);
  const instances = pinned(new Records<Instance>());
  const checkedNames = pinned(HashMap.new<u64, true, typeof OfAutoHashContext22>(OfAutoHashContext22));
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const names = multiArrayListItemsName(lockfile.packages);
  const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
  const res = multiArrayListItemsResolution(lockfile.packages);
  const instanceOf = pinned(vecOf<u32>(filled<u32>(res.length, 0xffffffff)));
  const end = res.length;
  for (let pkgId = 0; pkgId < end; pkgId++) {
    if (res[pkgId].tag !== TAG_Npm) continue;
    checkedNames.insertTrue(nameHashes[pkgId], true, autoHashContextCtxEql_U64);
    const candidates = index.byName.get(nameHashes[pkgId], autoHashContextCtxHash_U64, autoHashContextCtxEql_U64);
    if (candidates === null) continue;
    const current = res[pkgId].npm().version;
    const all = candidates.all();
    const matched = pinned(new Vec<usize>());
    for (const item of all) {
      if (!index.matches(item, current, buf)) continue;
      matched.push(item);
    }
    if (matched.length === 0) continue;
    for (const item of matched.all()) index.matchedBeforeInstall.set(item);
    instanceOf.room[pkgId] = instances.length;
    instances.push(
      new Instance(
        pkgId,
        kept(stringSlice(names[pkgId], buf)),
        nameHashes[pkgId],
        /* from */ fmtVersion(current, buf),
        current,
        /* advisories */ matched.moved(),
        /* edges */ new Records<Edge>(),
      ),
    );
  }
  if (instances.length !== 0) {
    const rootJson = !manager.lockfile.overrides.isEmpty() ? rootPackageJson(manager) : null;
    const lockfile = manager.lockfile;
    const buf2 = lockfile.buffers.stringBytes.bytes();
    const deps = lockfile.buffers.dependencies.all();
    const parentOf2 = pinned(vecOf<u32>(filled<u32>(deps.length, invalid_package_id)));
    const all = multiArrayListItemsDependencies(lockfile.packages);
    for (let pkgId = 0; pkgId < all.length; pkgId++) {
      const slice = all[pkgId];
      const end = Math.min(slice.end(), deps.length);
      const from = Math.min(slice.off, end);
      for (let i = from; i < end; i++) parentOf2.room[i] = pkgId >>> 0;
    }
    const lockfileAll = lockfile.buffers.resolutions.all();
    for (let depId = 0; depId < lockfileAll.length; depId++) {
      const target = lockfileAll[depId];
      if (target === invalid_package_id) continue;
      if (target >= instanceOf.length) continue;
      const instance = instanceOf.room[target];
      if (instance === 0xffffffff || behaviorIsOptionalPeer(deps[depId].behavior)) continue;
      const dep = deps[depId];
      const parent = parentOf2.room[depId];
      // A bundled copy ships inside its dependent whatever an override says.
      const rule = behaviorIsBundled(dep.behavior) ? null : appliedOverride(lockfile, depId >>> 0, dep);
      let pin = pinFor(lockfile, rootJson, dep, parent, rule, true);
      const latestFixes = !latest && pin !== null;
      if (latestFixes) pin = pinFor(lockfile, rootJson, dep, parent, rule, false);
      instances.room[instance].edges.push(
        new Edge(
          depId >>> 0,
          parent,
          effectiveNpmRange(lockfile, depId >>> 0, dep),
          kept(stringSlice((rule !== null ? overrideRuleVersion(rule) : dep.version).literal, buf2)),
          dependentLabel(lockfile, parent),
          rule !== null ? OverrideSelector.fromRule(rule, buf2).key(stringSlice(overrideRuleDep(rule).name, buf2)) : null,
          behaviorIsBundled(dep.behavior),
          behaviorIsPeer(dep.behavior) && !behaviorIsBundled(dep.behavior),
          latestFixes,
          pin,
        ),
      );
    }
  }
  const advisoriesEnd = advisories.length;
  const unmatched = pinned(new Vec<UnmatchedAdvisory>());
  for (let item = 0; item < advisoriesEnd; item++) {
    if (index.matchedBeforeInstall.isSet(item)) continue;
    unmatched.push(new UnmatchedAdvisory(kept(advisories[item].packageName), kept(index.range(item))));
  }
  sortVecBy(unmatched, (a, b) => orderNameFrom(a.name, a.range, b.name, b.range));
  unmatched.dedupAt(
    (i, k) => isSame(unmatched.room[i].name, unmatched.room[k].name) && isSame(unmatched.room[i].range, unmatched.room[k].range),
  );
  if (instances.length === 0)
    return new FixPlan(
      /* fixes */ new Vec<Pinned<PlannedFix>>(),
      new Records<BlockedFix>(),
      new Records<UnfixableFix>(),
      new Vec<ManifestUnavailable>(),
      unmatched.moved(),
      new Records<UnauditedRegistry>(),
      /* fixedVulnerabilities */ 0,
      /* remainingVulnerabilities */ advisories.length,
      /* checkedPackages */ checkedNames.size,
      quiet,
      /* advisories */ index,
      /* expectedGone */ new Vec<[u64, Bytes]>(),
    );
  manager.options.enable = manager.options.enable & (~ENABLE_MANIFEST_CACHE & 0xffff);
  manager.options.enable = manager.options.enable & (~ENABLE_MANIFEST_CACHE_CONTROL & 0xffff);
  const instances2 = instances.all();
  const ids = pinned(new Vec<u32>());
  ids.reserve(instances2.length);
  for (const item of instances2) ids.push(item.pkgId);
  const result = populateManifestCache(manager, { kind: PackagesKind.Exact, value: ids.all() });
  if (result instanceof ThrownInstallErrorError) return result;
  const log = logMut(manager);
  const logMsgs = log.msgs;
  const cacheCtx = manifestDiskCacheCtx(manager);
  const { minimumReleaseAgeMs: minAge, minimumReleaseAgeExcludes: excludes } = manager.options;
  const buf2 = manager.lockfile.buffers.stringBytes.bytes();
  const fixes = pinned(new Vec<Pinned<PlannedFix>>());
  const blocked = pinned(new Records<BlockedFix>());
  const unfixable = pinned(new Records<UnfixableFix>());
  const manifestUnavailable = pinned(new Vec<ManifestUnavailable>());
  const expectedGone = pinned(new Vec<[u64, Bytes]>());
  const advisoryStillPresent = pinned(index.matchedBeforeInstall.clone());
  advisoryStillPresent.toggleAll();
  for (const instance of instances.all()) {
    const expired: Gc<Ref<boolean>> = new Ref<boolean>(false);
    const scope = manager.options.scopeForPackageName(instance.name);
    const manifest = manager.manifests.byNameAllowExpired(cacheCtx, scope, instance.name, new ToRef<boolean>(expired), minAge !== null);
    if (manifest === null) {
      for (const a of instance.advisories.all()) advisoryStillPresent.set(a);
      const [error, detail] = takeManifestError(logMsgs, instance.name);
      manifestUnavailable.push(new ManifestUnavailable(instance.name, instance.from, error, detail));
      continue;
    }
    const manifestBuf = manifest.stringBuf;
    const releases = manifest.pkg.releases.keys.get(manifest.versions);
    const releasePkgs = manifest.pkg.releases.values.get(manifest.packageVersions);
    const ageLimit = minAge !== null && !manifest.shouldExcludeFromAgeFilter(excludes) ? minAge : null;
    const indices = index.byName.get(instance.nameHash, autoHashContextCtxHash_U64, autoHashContextCtxEql_U64);
    const nameAdvisories: Lasting<usize[]> = indices !== null ? indices.all() : [];
    const candidates = pinned(new Records<Candidate>());
    for (let i = 0; i < releases.length; i++) {
      const v = releases[i];
      if (v.order(instance.current, manifestBuf, buf2) === 1 && !nameAdvisories.some(x => index.matches(x, v, manifestBuf)))
        candidates.push(new Candidate(v, i, false));
    }
    const upgradeCount = candidates.length;
    for (let i = releases.length - 1; i >= 0; i--) {
      const v = releases[i];
      if (v.order(instance.current, manifestBuf, buf2) !== -1) continue;
      // The bulk response only has advisories for the release lines that are installed.
      const cur = instance.current;
      if (v.major !== cur.major || (v.major === 0n && v.minor !== cur.minor)) break;
      if (!nameAdvisories.some(x => index.matches(x, v, manifestBuf))) candidates.push(new Candidate(v, i, true));
    }
    if (candidates.length === 0) {
      for (const a of instance.advisories.all()) advisoryStillPresent.set(a);
      const ignoreTokens = mappedList<usize, Bytes>(instance.advisories.all(), item => kept(advisories[item].ignoreToken));
      sortVecUnstableBy(ignoreTokens, (a, b) => orderOfBytes(a, b));
      ignoreTokens.dedup((x, y) => isSame(x, y));
      unfixable.push(new UnfixableFix(instance.name, instance.from, ignoreTokens.moved()));
      continue;
    }
    const caretBuf = pinned(new Buf());
    let caret: Pinned<Group> | null = null;
    if (!latest && instance.edges.all().some(x => x.pin !== null)) {
      caretBuf.reserveExactly(instance.from.length + 1);
      caretBuf.push(ch("^"));
      caretBuf.add(instance.from);
      caret = parse(caretBuf.bytes(), SlicedString.init(caretBuf.bytes(), caretBuf.bytes()));
    }
    const edges = instance.edges.all();
    const target = pinned(new Vec<Target | null>());
    target.reserve(edges.length);
    for (const edge of edges) {
      const [from, end]: [usize, usize] = [0, upgradeCount];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        const v = candidates.room[item].version;
        if (!edge.bundled && edge.range !== null && edge.range.npm.version.satisfies(v, buf2, manifestBuf)) {
          found = item;
          break;
        }
      }
      const candidate = found;
      let target2: Target | null;
      if (candidate !== null) {
        target2 = new Target(candidate, false);
      } else {
        const [from2, end]: [usize, usize] = [0, upgradeCount];
        let common: usize | null = null;
        for (let item = from2; item < end; item++) {
          const v = candidates.room[item].version;
          if (edge.pin !== null && (latest || isSomeAnd(caret, group => group.satisfies(v, caretBuf.bytes(), manifestBuf)))) {
            common = item;
            break;
          }
        }
        target2 = common !== null ? new Target(common, true) : null;
      }
      let target3: Target | null;
      if (target2 !== null) {
        target3 = target2;
      } else {
        const to = candidates.length;
        const [from2, end]: [usize, usize] = [upgradeCount, to];
        let common: usize | null = null;
        for (let item = from2; item < end; item++) {
          const v = candidates.room[item].version;
          if (!edge.bundled && edge.range !== null && edge.range.npm.version.satisfies(v, buf2, manifestBuf)) {
            common = item;
            break;
          }
        }
        if (common !== null) {
          target3 = new Target(common, false);
        } else {
          const [from2, end]: [usize, usize] = [upgradeCount, to];
          let candidate: usize | null = null;
          for (let item = from2; item < end; item++) {
            const v = candidates.room[item].version;
            if (edge.pin !== null && (latest || isSomeAnd(caret, group => group.satisfies(v, caretBuf.bytes(), manifestBuf)))) {
              candidate = item;
              break;
            }
          }
          target3 = candidate !== null ? new Target(candidate, true) : null;
        }
      }
      target.push(target3);
    }
    const instanceEdges = instance.edges.all();
    const targets = target.all();
    const edges2 = instance.edges.all();
    const targets2 = target.all();
    const count = Math.min(edges2.length, targets2.length);
    let found: [Pinned<Edge>, Target] | null = null;
    for (let i = 0; i < count; i++) {
      const edge = edges2[i];
      const t = targets2[i];
      if (!(t !== null && t.candidate < upgradeCount)) continue;
      found = [edge, t];
      break;
    }
    if (found !== null) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, upgradeCount]);
      const from = ref.value[0];
      const end = ref.value[1];
      let common: usize | null = null;
      for (let item = from; item < end; item++) {
        const edges = instance.edges.all();
        const targets = target.all();
        const count = Math.min(edges.length, targets.length);
        let holds: boolean = true;
        for (let i = 0; i < count; i++) {
          const edge = edges[i];
          const t = targets[i];
          if (!(t !== null && t.candidate < upgradeCount)) continue;
          const v = candidates.room[item].version;
          const x = t.edit
            ? edge.pin !== null && (latest || isSomeAnd(caret, group => group.satisfies(v, caretBuf.bytes(), manifestBuf)))
            : !edge.bundled && edge.range !== null && edge.range.npm.version.satisfies(v, buf2, manifestBuf);
          if (!x) {
            holds = false;
            break;
          }
        }
        if (holds) {
          common = item;
          break;
        }
      }
      if (common !== null) {
        const targets = target.all();
        for (let i = 0; i < targets.length; i++) {
          if (targets[i] === null) continue;
          if (targets[i]!.candidate < upgradeCount) targets[i] = targets[i]!.withCandidate(common);
        }
      }
    }
    // If the root package.json depends on this package, every peer dependency on it uses the
    // root's copy, whatever range the peer declares (see `hoistDependency`).
    const edges3 = instance.edges.all();
    const targets3 = target.all();
    const count2 = Math.min(edges3.length, targets3.length);
    let rootTarget: Target | null | undefined = undefined;
    for (let i = 0; i < count2; i++) {
      const edge = edges3[i];
      if (edge.parent === 0 && !edge.peer) {
        rootTarget = targets3[i];
        break;
      }
    }
    let chosen: Pinned<Vec<usize>>;
    if (instance.edges.length === 0) {
      chosen = vecOf([0]);
    } else {
      // If the root's copy cannot be upgraded, upgrading a peer dependency has no effect.
      const edges = instance.edges.all();
      const targets = target.all();
      const count = Math.min(edges.length, targets.length);
      const vec = pinned(new Vec<usize>());
      for (let i = 0; i < count; i++) {
        const edge = edges[i];
        const t = targets[i];
        if (!!(edge.peer && rootTarget !== undefined && rootTarget === null)) continue;
        if (t === null) continue;
        vec.push(t.candidate);
      }
      chosen = vec;
    }
    sortSliceUnstableBy3(chosen.all(), (a, b) => orderOf(a, b));
    chosen.dedup((x, y) => x === y);
    for (const c of chosen.all()) {
      const candidate = candidates.room[c];
      const to = fmtVersion(candidate.version, manifestBuf);
      const edges = pinned(new Vec<PlannedEdge>());
      const edits = pinned(new Records<PackageJsonEdit>());
      const instanceEdges = instance.edges.all();
      const targets = target.all();
      const count = Math.min(instanceEdges.length, targets.length);
      for (let i = 0; i < count; i++) {
        const edge = instanceEdges[i];
        const t = targets[i];
        if (!(t !== null && t.candidate === c)) continue;
        const pin = edge.pin;
        if (pin !== null && t.edit) {
          if (!edits.all().some(x => x.sameSite(pin))) {
            const edit = pinned(pin.clone());
            edit.newLiteral = newLiteralFor(pin.oldLiteral, to, exact);
            edits.push(edit);
          }
          // A rewritten peer row is deferred by the differ and rebinds to the old package unless the edge is pinned too.
          // A range resolves to the vulnerable release again: `^1.0.1` takes 1.1.0.
          if (edge.peer || candidate.downgrade) edges.push(new PlannedEdge(edge.depId, edge.parent));
        } else {
          edges.push(new PlannedEdge(edge.depId, edge.parent));
        }
      }
      fixes.push(
        new PlannedFix(
          kept(instance.name),
          instance.nameHash,
          kept(instance.from),
          to,
          new VersionType<u64>(candidate.version.major, candidate.version.minor, candidate.version.patch, Tag.default()),
          edges.moved(),
          candidate.downgrade,
          /* tooRecent */ ageLimit !== null &&
            manifest.isVersionBlockedByAgeFilter(new FindResult(candidate.version, releasePkgs[candidate.index]), ageLimit, excludes),
          edits.moved(),
        ),
      );
    }
    const blockers = pinned(new Records<Blocker>());
    const edges4 = instance.edges.all();
    const targets4 = target.all();
    const count3 = Math.min(edges4.length, targets4.length);
    for (let i = 0; i < count3; i++) {
      const edge = edges4[i];
      const t = targets4[i];
      if (t !== null) continue;
      const dependent = edge.overrideRule !== null ? letters("package.json") : kept(edge.dependent);
      let range: Bytes;
      if (edge.bundled) {
        range = kept(instance.from);
      } else {
        const edgeRange = edge.range;
        if (edgeRange !== null) range = kept(stringSlice(edgeRange.literal, buf2));
        else range = kept(edge.literal);
      }
      const overrideRule = edge.overrideRule;
      const blocker = pinned(
        new Blocker(
          dependent,
          range,
          edge.bundled,
          edge.peer && edge.overrideRule === null && !edge.latestFixes,
          edge.latestFixes,
          overrideRule !== null ? kept(overrideRule) : null,
        ),
      );
      // Every edge a rule holds reports the same blocker.
      if (!anyFrom(0, blockers.length, i2 => blockers.room[i2].equals(blocker))) blockers.push(blocker);
    }
    if (blockers.length === 0) {
      expectedGone.push([instance.nameHash, instance.from]);
      continue;
    }
    // If the root's copy is upgraded, the vulnerable version is removed even though these peer
    // dependencies' ranges reject the new version.
    if (!(rootTarget !== undefined && rootTarget !== null && blockers.all().every(x => x.peer))) {
      for (const a of instance.advisories.all()) advisoryStillPresent.set(a);
    }
    blocked.push(
      new BlockedFix(
        instance.name,
        instance.from,
        /* needs */ fmtVersion(candidates.room[0].version, manifestBuf),
        candidates.room[0].downgrade,
        blockers.moved(),
      ),
    );
  }
  sortVecBy(fixes, (a, b) => {
    const order = orderNameFrom(a.name, a.from, b.name, b.from);
    return order !== 0 ? order : a.toVersion.order(b.toVersion, NOTHING, NOTHING);
  });
  sortVecBy2(blocked, (a: Pinned<BlockedFix>, b: Pinned<BlockedFix>): int => orderNameFrom(a.name, a.from, b.name, b.from));
  sortVecBy2(unfixable, (a: Pinned<UnfixableFix>, b: Pinned<UnfixableFix>): int => orderNameFrom(a.name, a.from, b.name, b.from));
  sortVecBy(manifestUnavailable, (a, b) => orderNameFrom(a.name, a.from, b.name, b.from));
  printManifestUnavailable(manager, manifestUnavailable.all());
  const remaining = advisoryStillPresent.count() >>> 0;
  return new FixPlan(
    fixes.moved(),
    blocked.moved(),
    unfixable.moved(),
    manifestUnavailable.moved(),
    unmatched.moved(),
    new Records<UnauditedRegistry>(),
    /* fixedVulnerabilities */ (advisories.length - remaining) >>> 0,
    remaining,
    /* checkedPackages */ checkedNames.size,
    quiet,
    /* advisories */ index,
    expectedGone.moved(),
  );
}

export function prepareInstall(manager: PackageManager, plan: Pinned<FixPlan>): true | ThrownInstallErrorError {
  const result = apply(manager, plan);
  if (result instanceof ThrownInstallErrorError) return result;
  if (plan.fixes.all().some(x => x.tooRecent)) {
    const minimumReleaseAgeExcludes = manager.options.minimumReleaseAgeExcludes;
    const plannedFixs = plan.fixes.all();
    const list =
      minimumReleaseAgeExcludes !== null
        ? pinned(
            vecOf<[Bytes, VersionType<u64> | null]>(
              minimumReleaseAgeExcludes.all().map(x => {
                const x2 = x[1];
                return [x[0], x2 !== null ? x2.clone() : null];
              }),
            ),
          )
        : pinned(new Vec<[Bytes, VersionType<u64> | null]>());
    for (const plannedFix of plannedFixs) {
      if (!plannedFix.tooRecent) continue;
      const name = release<Bytes>(kept(plannedFix.name));
      list.push([name, null]);
    }
    manager.options.minimumReleaseAgeExcludes = release<Pinned<Vec<[Bytes, VersionType<u64> | null]>>>(list);
  }
  const plannedFixs = plan.fixes.all();
  const vec = pinned(new Vec<Pinned<PlannedFix>>());
  for (const plannedFix of plannedFixs) {
    if (plannedFix.edges.length === 0) continue;
    vec.push(plannedFix.clone());
  }
  manager.auditFixPins = vec.all();
  manager.options.do_ = manager.options.do_ & (~DO_SUMMARY & 0xffff);
  return true;
}

export function enqueuePlannedFixes(manager: PackageManager): true | ThrownInstallErrorError {
  const pins = manager.auditFixPins;
  manager.auditFixPins = [];
  packageManagerGetCacheDirectory(manager);
  packageManagerGetTemporaryDirectory(manager);
  manager.options.enable = manager.options.enable | ENABLE_FORCE_SAVE_LOCKFILE;
  for (const pin of pins) {
    for (const edge of pin.edges.all()) {
      const liveEdge2 = liveEdge(manager.lockfile, pin, edge);
      if (liveEdge2 === null) continue;
      const [liveDepId, pkgName] = liveEdge2;
      const result = enqueuePinnedAs(manager, liveDepId, pkgName, pin.toVersion);
      if (result instanceof ThrownInstallErrorError) return result;
      manager.summary.update = (manager.summary.update + 1) >>> 0;
    }
  }
  return true;
}

function liveEdge(lockfile: Lockfile, pin: Pinned<PlannedFix>, edge: PlannedEdge): [u32, SemverStringString] | null {
  const deps = lockfile.buffers.dependencies.all();
  const at = edge.depId;
  if (at >= lockfile.buffers.resolutions.length) return null;
  const target = lockfile.buffers.resolutions.room[at];
  const all = multiArrayListItemsResolution(lockfile.packages);
  if (target >= all.length) return null;
  const res = all[target];
  if (
    res.tag !== TAG_Npm ||
    multiArrayListItemsNameHash(lockfile.packages)[target] !== pin.nameHash ||
    !isSame(fmtVersion(res.npm().version, lockfile.buffers.stringBytes.bytes()), pin.from)
  )
    return null;
  const pkgName = multiArrayListItemsName(lockfile.packages)[target];
  const dependencies = multiArrayListItemsDependencies(lockfile.packages);
  const edgeAt = edge.parent;
  if (edgeAt >= dependencies.length) return [edge.depId, pkgName];
  const slice = dependencies[edgeAt];
  if (slice.contains(edge.depId)) return [edge.depId, pkgName];
  const planned = deps[edge.depId];
  const dependencys = slice.get(deps);
  const x = positionFrom(0, dependencys.length, i => {
    const dep = dependencys[i];
    return dep.nameHash === planned.nameHash && dep.behavior === planned.behavior;
  });
  if (x === null) return null;
  return [(slice.off + (x >>> 0)) >>> 0, pkgName];
}

/** Re-resolves the edge `depId` (which must currently resolve to an npm package) to exactly `toVersion`. */
export function enqueuePinned(manager: PackageManager, depId: u32, toVersion: VersionType<u64>): true | ThrownInstallErrorError {
  const target = manager.lockfile.buffers.resolutions.room[depId];
  const pkgName = multiArrayListItemsName(manager.lockfile.packages)[target];
  return enqueuePinnedAs(manager, depId, pkgName, toVersion);
}

function enqueuePinnedAs(
  manager: PackageManager,
  depId: u32,
  pkgName: SemverStringString,
  toVersion: VersionType<u64>,
): true | ThrownInstallErrorError {
  const row = pinned(manager.lockfile.buffers.dependencies.room[depId].clone());
  const pinned2 = pinned(
    new Dependency(
      row.nameHash,
      row.name,
      new DependencyVersion([0n], {
        kind: DependencyVersionValueKind.Npm,
        value: new NpmInfo(pkgName, Group.from(toVersion), true),
      }),
      behaviorWith(row.behavior, BEHAVIOR_PEER, false),
    ),
  );
  manager.lockfile.buffers.resolutions.room[depId] = invalid_package_id;
  return enqueueDependencyWithMain(manager, depId, pinned2, invalid_package_id, false);
}
