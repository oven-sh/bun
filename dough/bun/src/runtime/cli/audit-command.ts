"use on demand";
import { Buf, stripPrefix, stripSuffix, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, kept } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { u64OfFloat } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, Ptr, aim, givenUp } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, chunkByList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64 } from "dough";
import { JsonValueKind, type ObjectJSON, jsonValueAsArray, jsonValueAsObject } from "../../ast/e.ts";
import { DataKind } from "../../ast/expr.ts";
import { Log, Source } from "../../ast/index.ts";
import { storeRefGet2 } from "../../ast/nodes.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { escapeControlCharsFmt_BStr, formatJsonStringUtf8, jsonFormatterUTF8OptionsDefault, redactedNpmUrl } from "../../bun-core/fmt.ts";
import { package_json_version_with_sha, startTime } from "../../bun-core/global.ts";
import { withoutTrailingSlash } from "../../bun-core/index.ts";
import {
  Destination,
  enableAnsiColorsStdout,
  enableColorFor,
  errGeneric,
  printStartEndStdout,
  printTintedTo,
  printTo,
} from "../../bun-core/output.ts";
import { indexOf, order } from "../../bun-core/string/immutable.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import { getcwd } from "../../bun-core/util.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import type { DynamicBitSet } from "../../collections/bit-set.ts";
import { sortVecBy } from "../../collections/index-sort.ts";
import { HashMap, OfAutoHashContext22, autoHashContextCtxEql_U64, autoHashContextCtxHash_U64 } from "../../collections/zig-hash-map.ts";
import { vecBoxU8sDefault } from "../../common/answers.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { dropAsyncHTTP } from "../../common/members.ts";
import { ThrownDeflateErrorError } from "../../deflate/error.ts";
import { Method } from "../../http-types/method.ts";
import { ErrorKind as HttpErrorErrorKind, ThrownHttpErrorError, errorName } from "../../http/error.ts";
import { HeaderBuilder } from "../../http/header-builder.ts";
import type { HTTPResponseMetadata } from "../../http/index.ts";
import type { Dependency } from "../../install-types/resolver-hooks.ts";
import {
  Advisory,
  UnauditedRegistry,
  exitUnlessLockfileMatchesPackageJson,
  exitUnlessLockfileWritable,
  planFixes,
  prepareInstall,
  printUnaudited,
  vulnWord,
} from "../../install/audit-fix.ts";
import { ErrorKind as InstallErrorErrorKind, ThrownInstallErrorError } from "../../install/error.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
} from "../../install/lockfile/package.ts";
import { Options, packages as lockfileReachablePackages } from "../../install/lockfile/reachable.ts";
import type { Scope } from "../../install/npm.ts";
import { Subcommand, init, loadLockfileFromCwd, loadLockfileFromCwdOrExit, registryRequest } from "../../install/package-manager.ts";
import { AuditLevel, CommandLineArguments, auditLevelShouldIncludeSeverity } from "../../install/package-manager/command-line-arguments.ts";
import { LogLevel } from "../../install/package-manager/package-manager-options.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { TAG_Npm, TAG_Workspace } from "../../install/resolution.ts";
import { sendWithRetries } from "../../install/retry-timer.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { exit } from "../../model/core.ts";
import { flush, writer } from "../../model/core/output.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { installWithManager } from "../../model/install/package-manager-real/install-with-manager.ts";
import { compressToVec } from "../../model/zlib/one-shot.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { ParsedJson } from "../../parsers/json.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { installCommandHandleError } from "./install-command.ts";
import { packageManagerCommandHandleLoadLockfileErrorsFor } from "./package-manager-command.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError } from "../error.ts";
import { stringSlice } from "../../semver/index.ts";
import { URL } from "../../url/index.ts";
import { Container } from "../../zlib/deflate/index.ts";
import { LEVEL_DEFAULT } from "../../zlib/one-shot/index.ts";

class ToIdOfVulnerabilityInfo extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<VulnerabilityInfo>) {
    super();
  }

  get(): Bytes {
    return this.it.id;
  }

  set(x: Bytes): void {
    this.it.id = x;
  }
}

class ToSeverityOfVulnerabilityInfo extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<VulnerabilityInfo>) {
    super();
  }

  get(): Bytes {
    return this.it.severity;
  }

  set(x: Bytes): void {
    this.it.severity = x;
  }
}

class ToTitleOfVulnerabilityInfo extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<VulnerabilityInfo>) {
    super();
  }

  get(): Bytes {
    return this.it.title;
  }

  set(x: Bytes): void {
    this.it.title = x;
  }
}

class ToUrlOfVulnerabilityInfo extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<VulnerabilityInfo>) {
    super();
  }

  get(): Bytes {
    return this.it.url;
  }

  set(x: Bytes): void {
    this.it.url = x;
  }
}

class ToVulnerableVersionsOfVulnerabilityInfo extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<VulnerabilityInfo>) {
    super();
  }

  get(): Bytes {
    return this.it.vulnerableVersions;
  }

  set(x: Bytes): void {
    this.it.vulnerableVersions = x;
  }
}

class VulnerabilityInfo implements Value {
  constructor(
    public severity: Bytes,
    public title: Bytes,
    public url: Bytes,
    public vulnerableVersions: Bytes,
    public id: Bytes,
    readonly packageName: Bytes,
  ) {}

  moved(): VulnerabilityInfo {
    return new VulnerabilityInfo(this.severity, this.title, this.url, this.vulnerableVersions, this.id, this.packageName);
  }
}

class AuditStats implements Value {
  constructor(
    public checked: usize,
    public skipped: usize,
    public belowLevel: u32,
    public ignored: u32,
  ) {}

  static default(): AuditStats {
    return new AuditStats(/* checked */ 0, /* skipped */ 0, /* belowLevel */ 0, /* ignored */ 0);
  }
}

function plural(n: usize): string {
  "use inline";
  if (n === 1) return "";
  return "s";
}

function auditLevelName(level: AuditLevel): string {
  "use inline";
  switch (level) {
    case AuditLevel.Low:
      return "low";
    case AuditLevel.Moderate:
      return "moderate";
    case AuditLevel.High:
      return "high";
    default:
      return "critical";
  }
}

function printNoVulnerabilities(stats: Pinned<AuditStats>, auditLevel: AuditLevel | null): void {
  const p = plural(stats.checked);
  const statsP = stats.checked;
  printTintedTo(Destination.Stdout, c => `${c.green}No vulnerabilities found${c.r} ${c.d}(checked ${statsP} package${p}`);
  if (stats.belowLevel > 0) {
    if (auditLevel !== null) {
      const p12 = auditLevelName(auditLevel);
      printTo(Destination.Stdout, `, ${stats.belowLevel} below --audit-level=${p12}`);
    }
  }
  if (stats.ignored > 0) {
    printTo(Destination.Stdout, `, ${stats.ignored} ignored`);
  }
  if (stats.skipped > 0) {
    printTo(Destination.Stdout, `, ${stats.skipped} skipped`);
  }
  printTintedTo(Destination.Stdout, c => `)${c.r} `);
  printStartEndStdout(startTime(), nanoTimestamp());
  printTo(Destination.Stdout, `\n`);
  flush();
}

function defaultRegistryHref(pm: PackageManager): Bytes {
  "use inline";
  return withoutTrailingSlash(pm.options.scope.url.href);
}

function reportBadResponse(registry: Bytes, reason: SkipReason): void {
  errGeneric(
    reason.kind === SkipReasonKind.NotAdvisories
      ? "invalid audit response from {f}: not a list of advisories"
      : reason.kind === SkipReasonKind.Empty
        ? "empty audit response from {f}"
        : "{f} returned a non-JSON audit response",
    [displayed(redactedNpmUrl(registry))],
  );
}

export function auditCommandExec(ctx: ContextData): never {
  "use tool";
  const cli = CommandLineArguments.parse(Subcommand.Audit);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const auditLevel = cli.auditLevel;
  const auditIgnoreList = cli.auditIgnoreList;
  const fix = cli.positionals.length > 1 && isText(cli.positionals[1], "fix");
  if (fix && cli.positionals.length > 2) {
    errGeneric("bun audit fix does not take arguments, it always fixes the whole lockfile");
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun audit --help' for more information\n`);
    exit(1);
  }
  if (!fix && cli.positionals.length > 1) {
    errGeneric('unknown subcommand "{s}" for bun audit', [asUtf8(cli.positionals[1])]);
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} did you mean 'bun audit fix'?\n`);
    exit(1);
  }
  const result = init(ctx, cli, Subcommand.Audit);
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    if (err.kind === InstallErrorErrorKind.MissingPackageJSON) {
      const cwdBuf = pinned(pathBufferPoolGet());
      try {
        const cwd = caught((): Bytes => getcwd(cwdBuf.buf), ThrownErrorError);
        if (!(cwd instanceof ThrownErrorError)) errGeneric('No package.json was found for directory "{s}"', [asUtf8(cwd)]);
        else errGeneric("No package.json was found");
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Run "bun init" to initialize a project\n`);
        exit(1);
      } finally {
        cwdBuf.drop();
      }
      unreachable();
    }
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(err));
  }
  const v = result as [PackageManager, Bytes];
  const manager: PackageManager = v[0];
  const originalCwd = v[1];
  const jsonOutput = manager.options.jsonOutput;
  if (!jsonOutput && manager.options.shouldPrintCommandName()) {
    const p = fix ? " fix" : "";
    const p2 = package_json_version_with_sha;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun audit${p} ${c.r}${c.d}v${p2}${c.r}\n\n`);
    flush();
  }
  const logLevel = manager.options.logLevel;
  const loadLockfile = loadLockfileFromCwd(manager, true);
  packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile, logLevel, "audit");
  if (fix) return auditCommandAuditFix(ctx, manager, jsonOutput, auditLevel, auditIgnoreList, originalCwd);
  const code = auditCommandAudit(manager, jsonOutput, auditLevel, auditIgnoreList);
  exit(code);
}

function auditCommandAudit(pm: PackageManager, jsonOutput: boolean, auditLevel: AuditLevel | null, ignoreList: Lasting<Bytes[]>): u32 {
  const dependencyTree = pinned(buildDependencyTree(pm));
  const collected = collectPackagesForAudit(pm, true);
  const responses = sendAuditRequests(pm, collected, true, jsonOutput);
  const { stats, responseText } = responses;
  if (jsonOutput) {
    const vulnerabilities = caught(
      (): Pinned<Vec<Pinned<VulnerabilityInfo>>> => collectVulnerabilities(responseText, auditLevel, ignoreList, stats),
      ThrownSkipReason,
    );
    if (!(vulnerabilities instanceof ThrownSkipReason && vulnerabilities.error.kind === SkipReasonKind.NotJson)) {
      let result: true | ThrownErrorError;
      try {
        writer().writeAll(responseText);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result = e;
      }
      let result2: true | ThrownErrorError;
      try {
        writer().writeAll(letters("\n"));
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result2 = e;
      }
    }
    if (!(vulnerabilities instanceof ThrownSkipReason)) return bitOf(vulnerabilities.length !== 0);
    const reason = vulnerabilities.error;
    reportBadResponse(defaultRegistryHref(pm), reason);
    return 1;
  }
  return printEnhancedAuditReport(responseText, pm, collected, dependencyTree, auditLevel, ignoreList, stats);
}

function auditCommandAuditFix(
  ctx: ContextData,
  pm: PackageManager,
  jsonOutput: boolean,
  auditLevel: AuditLevel | null,
  ignoreList: Lasting<Bytes[]>,
  originalCwd: Bytes,
): never {
  const result = exitUnlessLockfileMatchesPackageJson(pm);
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  exitUnlessLockfileWritable(pm);
  const first = auditForFix(pm, auditLevel, ignoreList, true);
  if (first.advisories.length === 0 && !jsonOutput) {
    if (pm.options.logLevel !== LogLevel.Silent) printNoVulnerabilities(first.stats, auditLevel);
    exit(0);
  }
  const dryRun = pm.options.dryRun;
  const plan = planFixes(pm, first.advisories.all());
  let e2: ThrownInstallErrorError;
  if (plan instanceof ThrownInstallErrorError) {
    e2 = plan;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
  }
  plan.unaudited.become(first.unaudited);
  if (!jsonOutput) plan.printSections();
  if (dryRun || plan.fixes.length === 0) exit(plan.finishPlanned(jsonOutput, dryRun));
  const result2 = prepareInstall(pm, plan);
  let e3: ThrownInstallErrorError;
  if (result2 instanceof ThrownInstallErrorError) {
    e3 = result2;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e3.error));
  }
  const result3 = installWithManager(pm, ctx, pm.rootPackageJsonPath, originalCwd);
  if (result3 instanceof ThrownInstallErrorError) {
    installCommandHandleError(errorFromInstallErrorError(result3.error));
    exit(1);
  }
  if (pm.anyFailedToInstall) exit(1);
  // Audit the saved lockfile, which is what the next `bun audit` reads. The copy in memory
  // can contain a package that was not saved.
  loadLockfileFromCwdOrExit(pm, "nothing to audit");
  const reaudit = auditForFix(pm, auditLevel, ignoreList, false);
  if (jsonOutput) plan.unaudited.become(reaudit.unaudited);
  exit(plan.finishInstalled(pm.lockfile, reaudit.advisories.all(), jsonOutput));
}

function buildDependencyTree(pm: PackageManager): StringHashMap<Pinned<Vec<Bytes>>, Vec<Pinned<Vec<Bytes>>>, typeof OfBytes3> {
  const dependencyTree = pinned(StringHashMap.default2<Pinned<Vec<Bytes>>, typeof OfBytes3>(OfBytes3));
  const packages = pm.lockfile.packages;
  const pkgNames = multiArrayListItemsName(packages);
  const pkgDependencies = multiArrayListItemsDependencies(packages);
  const pkgResolutions = multiArrayListItemsResolutions(packages);
  const pkgResolution = multiArrayListItemsResolution(packages);
  const buf = pm.lockfile.buffers.stringBytes.bytes();
  const dependencies = pm.lockfile.buffers.dependencies.all();
  const resolutions = pm.lockfile.buffers.resolutions.all();
  const end = pkgNames.length;
  for (let pkgIdx = 0; pkgIdx < end; pkgIdx++) {
    const packageName = stringSlice(pkgNames[pkgIdx], buf);
    if (pkgResolution[pkgIdx].tag !== TAG_Npm) continue;
    const depSlice = pkgDependencies[pkgIdx].get(dependencies);
    const resSlice = pkgResolutions[pkgIdx].get<u32>(resolutions);
    const count = Math.min(depSlice.length, resSlice.length);
    for (let i = 0; i < count; i++) {
      const resolvedPkgId = resSlice[i];
      if (resolvedPkgId >= pkgNames.length) continue;
      const resolvedName = stringSlice(pkgNames[resolvedPkgId], buf);
      // `StringHashMap.getOrPut` always boxes the key on miss.
      dependencyTree.getOrPut<typeof OfBytes3>(resolvedName, vecBoxU8sDefault).valuePtr.push(kept(packageName));
    }
  }
  return dependencyTree.moved();
}

class AuditRegistry implements Value {
  constructor(
    readonly href: Bytes,
    readonly urlHash: u64,
    readonly authorization: Pinned<Buf> | null,
    readonly isDefault: boolean,
  ) {}

  static fromScope(scope: Pinned<Scope>, isDefault: boolean): AuditRegistry {
    return new AuditRegistry(kept(withoutTrailingSlash(scope.url.href)), scope.urlHash, scope.authorization(scope.url.url()), isDefault);
  }
}

class AuditRequest implements Value {
  constructor(
    readonly registry: AuditRegistry,
    readonly packages: Inline<Pinned<Vec<Pinned<PackageVersions>>>>,
    readonly body: Bytes,
  ) {}
}

class CollectPackagesResult implements Value {
  constructor(readonly requests: Pinned<Vec<Pinned<AuditRequest>>>) {}

  installedVersions(name: Bytes): Lasting<Bytes[]> {
    const all = this.requests.all();
    let package_: Pinned<PackageVersions> | null = null;
    outer: for (const part of all) {
      for (const package2 of part.packages.all()) {
        if (isSame(package2.name, name)) {
          package_ = package2;
          break outer;
        }
      }
    }
    if (package_ !== null) return package_.versions.all();
    return [];
  }
}

class AuditResponses implements Value {
  constructor(
    readonly responseText: Bytes,
    readonly unaudited: Pinned<Records<UnauditedRegistry>>,
    readonly stats: Pinned<AuditStats>,
  ) {}
}

class FixAudit implements Value {
  constructor(
    readonly advisories: Pinned<Vec<Advisory>>,
    readonly unaudited: Pinned<Records<UnauditedRegistry>>,
    readonly stats: Pinned<AuditStats>,
  ) {}
}

class PackageVersions implements Value {
  constructor(
    readonly name: Bytes,
    readonly versions: Inline<Pinned<Vec<Bytes>>>,
  ) {}
}

const enum SkipReasonKind {
  Status,
  Send,
  Empty,
  NotJson,
  NotAdvisories,
}
type SkipReason =
  | { readonly kind: SkipReasonKind.Status; readonly value: u32 }
  | { readonly kind: SkipReasonKind.Send; readonly value: string }
  | { readonly kind: SkipReasonKind.Empty }
  | { readonly kind: SkipReasonKind.NotJson }
  | { readonly kind: SkipReasonKind.NotAdvisories };

function skipReasonFmt(self: SkipReason, f: Formatter): true | null {
  switch (self.kind) {
    case SkipReasonKind.Status: {
      const status = self.value;
      f.add(`${status}`);
      return true;
    }
    case SkipReasonKind.Send: {
      const name = self.value;
      f.add(name);
      return true;
    }
    case SkipReasonKind.Empty:
      f.add("empty response");
      return true;
    case SkipReasonKind.NotJson:
      f.add("non-JSON response");
      return true;
    case SkipReasonKind.NotAdvisories:
      f.add("not a list of advisories");
      return true;
  }
}

function unaudited(request: Pinned<AuditRequest>, reason: SkipReason): UnauditedRegistry {
  const registry = URL.parse(request.registry.href).hrefWithoutAuth();
  const withoutTrailingSlash2 = kept(withoutTrailingSlash(registry));
  const all = request.packages.all();
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(all.length);
  for (const item of all) vec.push(kept(item.name));
  const buffer = pinned(Buf.ofText(formatted(f => skipReasonFmt(reason, f))));
  return new UnauditedRegistry(withoutTrailingSlash2, vec.moved(), buffer.bytes());
}

function collectPackagesForAudit(pm: PackageManager, applyOmit: boolean): CollectPackagesResult {
  const rootId = pm.rootPackageId.get(pm.lockfile, pm.workspaceNameHash);
  const groups = pinned(
    vecOf<[AuditRegistry, Pinned<Vec<Pinned<PackageVersions>>>]>([
      [AuditRegistry.fromScope(pm.options.scope, true), new Vec<Pinned<PackageVersions>>()],
    ]),
  );
  const features = pm.options.localPackageFeatures;
  const omitsSomething = applyOmit && !(features.devDependencies && features.optionalDependencies && features.peerDependencies);
  const wantedPackages: Pinned<DynamicBitSet> | null = omitsSomething
    ? lockfileReachablePackages(
        pm.lockfile,
        pm.lockfile.buffers.resolutions.all(),
        new Options(
          rootId,
          features.devDependencies,
          features.optionalDependencies,
          features.peerDependencies,
          /* optionalPeer */ false,
          /* bundled */ true,
          /* platform */ null,
        ),
      )
    : null;
  const options = pm.options;
  const packages = pm.lockfile.packages;
  const pkgNames = multiArrayListItemsName(packages);
  const pkgNameHashes = multiArrayListItemsNameHash(packages);
  const pkgResolutions = multiArrayListItemsResolution(packages);
  const buf = pm.lockfile.buffers.stringBytes.bytes();
  const byName = pinned(HashMap.withCapacity_2<u64, [usize, usize], typeof OfAutoHashContext22>(pkgNames.length, OfAutoHashContext22));
  const verScratch = pinned(new Buf());
  const count = Math.min(pkgNames.length, pkgResolutions.length);
  for (let idx = 0; idx < count; idx++) {
    const name = pkgNames[idx];
    const res = pkgResolutions[idx];
    if (idx >>> 0 === rootId || res.tag !== TAG_Npm || (wantedPackages !== null && !wantedPackages.isSet(idx))) continue;
    const found = byName.get(pkgNameHashes[idx], autoHashContextCtxHash_U64, autoHashContextCtxEql_U64);
    let groupIdx: usize;
    let listIdx: usize;
    if (found !== null) {
      groupIdx = found[0];
      listIdx = found[1];
    } else {
      const nameSlice = stringSlice(name, buf);
      const packageScope = options.scopeForPackageName(nameSlice);
      const all = groups.all();
      const i = positionFrom(0, all.length, i2 => {
        const registry = all[i2][0];
        return registry.urlHash === packageScope.urlHash;
      });
      let groupIdx2: usize;
      if (i !== null) {
        groupIdx2 = i;
      } else {
        groups.push([AuditRegistry.fromScope(packageScope, false), new Vec<Pinned<PackageVersions>>()]);
        groupIdx2 = groups.length - 1;
      }
      const packagesList = groups.room[groupIdx2][1];
      packagesList.push(new PackageVersions(kept(nameSlice), new Vec<Bytes>()));
      const found = packagesList.length - 1;
      byName.put(pkgNameHashes[idx], [groupIdx2, found]);
      groupIdx = groupIdx2;
      listIdx = found;
    }
    const foundPackage = groups.room[groupIdx][1].room[listIdx];
    verScratch.length = 0;
    verScratch.addText(formatted(f => res.npm().version.fmt(buf).fmt(f)));
    const versions = foundPackage.versions;
    if (!versions.all().some(x => isSame(x, verScratch.bytes()))) versions.push(kept(verScratch.bytes()));
  }
  const all = groups.all();
  const requests = pinned(new Vec<Pinned<AuditRequest>>());
  for (let item = 0; item < all.length; item++) {
    const allItem = all[item];
    const list = allItem[1];
    if (!(item === 0 || list.length !== 0)) continue;
    const allItemList = allItem[1];
    const registry = allItem[0];
    const body = buildBody(allItemList.all());
    requests.push(new AuditRequest(registry, allItemList.moved(), body));
  }
  return new CollectPackagesResult(requests);
}

function buildBody(packagesList: Lasting<Pinned<PackageVersions>[]>): Bytes {
  const body = pinned(new Buf(0x400));
  body.push(ch("{"));
  for (let pkgIdx = 0; pkgIdx < packagesList.length; pkgIdx++) {
    const package_ = packagesList[pkgIdx];
    if (pkgIdx > 0) body.push(ch(","));
    body.addText(displayed(formatJsonStringUtf8(package_.name, jsonFormatterUTF8OptionsDefault())));
    body.push(ch(":"));
    body.push(ch("["));
    const all = package_.versions.all();
    for (let verIdx = 0; verIdx < all.length; verIdx++) {
      const version = all[verIdx];
      if (verIdx > 0) body.push(ch(","));
      body.addText(displayed(formatJsonStringUtf8(version, jsonFormatterUTF8OptionsDefault())));
    }
    body.push(ch("]"));
  }
  body.push(ch("}"));
  return body.bytes();
}

function sendAuditRequests(pm: PackageManager, collected: CollectPackagesResult, warn: boolean, echoJson: boolean): AuditResponses {
  const bodies = pinned(roomy<Bytes>(collected.requests.length));
  const unauditedRegistries = pinned(new Records<UnauditedRegistry>());
  const stats = pinned(AuditStats.default());
  for (const request of collected.requests.all()) {
    const body = caught(() => sendAuditRequest(pm, request.registry, request.body, echoJson), ThrownSkipReason);
    if (!(body instanceof ThrownSkipReason)) {
      stats.checked += request.packages.length;
      bodies.push(body);
    } else {
      const reason = body.error;
      stats.skipped += request.packages.length;
      unauditedRegistries.push(unaudited(request, reason));
    }
  }
  if (warn && pm.options.logLevel !== LogLevel.Silent) printUnaudited(unauditedRegistries.all());
  return new AuditResponses(mergeBulkBodies(bodies.all()), unauditedRegistries, stats);
}

function auditForFix(pm: PackageManager, auditLevel: AuditLevel | null, ignoreList: Lasting<Bytes[]>, warn: boolean): FixAudit {
  const collected = collectPackagesForAudit(pm, false);
  const responses = sendAuditRequests(pm, collected, warn, false);
  const stats = responses.stats;
  const vulnerabilities = caught(
    (): Pinned<Vec<Pinned<VulnerabilityInfo>>> => collectVulnerabilities(responses.responseText, auditLevel, ignoreList, stats),
    ThrownSkipReason,
  );
  if (vulnerabilities instanceof ThrownSkipReason) {
    const reason = vulnerabilities.error;
    reportBadResponse(defaultRegistryHref(pm), reason);
    exit(1);
  }
  const all = vulnerabilities.all();
  const advisories = pinned(new Vec<Advisory>());
  advisories.reserve(all.length);
  for (const item of all) advisories.push(toAdvisory(item));
  return new FixAudit(advisories, responses.unaudited, stats);
}

function isEmptyBulkBody(body: Bytes): boolean {
  "use inline";
  const rest = stripPrefix(trimAscii(body), "{");
  const bytes = rest !== null ? stripSuffix(rest, "}") : null;
  return bytes !== null && trimAscii(bytes).length === 0;
}

function mergeBulkBodies(bodies: Lasting<Bytes[]>): Bytes {
  let left = bodies;
  let first: Bytes | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const body = left2[0];
    if (isEmptyBulkBody(body)) continue;
    first = body;
    break;
  }
  if (first === null) return bodies.length > 0 ? kept(bodies[0]) : NOTHING;
  let bytes: Bytes | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const body = left2[0];
    if (isEmptyBulkBody(body)) continue;
    bytes = body;
    break;
  }
  const second = bytes;
  if (second === null) return kept(first);
  let sum: usize = 0;
  for (const body of bodies) sum += body.length;
  const merged = pinned(new Buf(sum));
  merged.push(ch("{"));
  let count = 0;
  for (const item of [first, second] as const) {
    const i = count++;
    const body = trimAscii(item);
    const rest = stripPrefix(body, "{");
    const bytes = rest !== null ? stripSuffix(rest, "}") : null;
    const inner = bytes ?? body;
    if (i > 0) merged.push(ch(","));
    merged.add(inner);
  }
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const body2 = left2[0];
    if (isEmptyBulkBody(body2)) continue;
    const i = count++;
    const body = trimAscii(body2);
    const rest = stripPrefix(body, "{");
    const bytes = rest !== null ? stripSuffix(rest, "}") : null;
    const inner = bytes ?? body;
    if (i > 0) merged.push(ch(","));
    merged.add(inner);
  }
  merged.push(ch("}"));
  return merged.bytes();
}

function sendAuditRequest(pm: PackageManager, registry: AuditRegistry, body: Bytes, echoJson: boolean): Bytes {
  let compressedBody: Pinned<Buf>;
  try {
    compressedBody = compressToVec(body, Container.Gzip, LEVEL_DEFAULT);
  } catch (e) {
    if (!(e instanceof ThrownDeflateErrorError)) throw e;
    givenUp();
  }
  const pairs = pinned(
    vecOf<[Bytes, Bytes]>([
      [letters("accept"), letters("application/json")],
      [letters("content-type"), letters("application/json")],
      [letters("content-encoding"), letters("gzip")],
    ]),
  );
  const authorization = registry.authorization;
  if (authorization !== null) pairs.push([letters("authorization"), authorization.bytes()]);
  const headers = HeaderBuilder.fromPairs(pairs.all());
  const urlStr = pinned(Buf.ofText(`${asUtf8(registry.href)}/-/npm/v1/security/advisories/bulk`));
  const responseBuf = MutableString.init(0x400);
  const req = registryRequest(
    pm,
    Method.POST,
    URL.parse(urlStr.bytes()),
    headers.entries,
    headers.content.writtenSlice(),
    compressedBody.bytes(),
  );
  let reqLives = true;
  try {
    // A registry URL that is not http(s) is a configuration error, not a registry without an audit endpoint.
    let isFatal = registry.isDefault;
    // This POST is safe to retry, because it changes nothing on the registry.
    let result: HTTPResponseMetadata | ThrownHttpErrorError;
    try {
      reqLives = false;
      result = sendWithRetries(pm, req, responseBuf);
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      result = e;
    }
    let reason: SkipReason;
    done: {
      if (!(result instanceof ThrownHttpErrorError)) {
        const res = result;
        if (res.response.statusCode >= 400) {
          reason = { kind: SkipReasonKind.Status, value: res.response.statusCode };
          break done;
        }
      }
      if (!(result instanceof ThrownHttpErrorError)) {
        const response = responseBuf.list.bytes();
        // Before the bodies are merged, so that the registry that sent this one is named.
        let vulnerabilityInfos: Pinned<Vec<Pinned<VulnerabilityInfo>>> | ThrownSkipReason;
        try {
          const room = pinned(AuditStats.default());
          vulnerabilityInfos = collectVulnerabilities(response, null, [], room);
        } catch (e) {
          if (!(e instanceof ThrownSkipReason)) throw e;
          vulnerabilityInfos = e;
        }
        if (!(vulnerabilityInfos instanceof ThrownSkipReason)) return kept(response);
        const vulnerabilityInfosReason = vulnerabilityInfos.error;
        reason = vulnerabilityInfosReason;
      } else {
        if (!(result instanceof ThrownHttpErrorError)) unreachable();
        const err = result.error;
        isFatal ||= err.kind === HttpErrorErrorKind.UnsupportedProtocol;
        reason = { kind: SkipReasonKind.Send, value: errorName(err) };
      }
    }
    if (!isFatal) throw new ThrownSkipReason(reason);
    const reason2 = reason;
    if (reason2.kind === SkipReasonKind.Empty || reason2.kind === SkipReasonKind.NotJson || reason2.kind === SkipReasonKind.NotAdvisories) {
      if (echoJson && reason.kind === SkipReasonKind.NotAdvisories) {
        let result: true | ThrownErrorError;
        try {
          writer().writeAll(responseBuf.list.bytes());
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          result = e;
        }
        let result2: true | ThrownErrorError;
        try {
          writer().writeAll(letters("\n"));
          result2 = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          result2 = e;
        }
        flush();
      }
      reportBadResponse(registry.href, reason);
    } else {
      const p = redactedNpmUrl(urlStr.bytes());
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${c.red}${c.b}POST${c.r}${c.red} ${displayed(p)}${c.d} - ${formatted(f => skipReasonFmt(reason2, f))}${c.r}\n`,
      );
    }
    exit(1);
  } finally {
    if (reqLives) dropAsyncHTTP(req);
  }
  unreachable();
}

function parseVulnerability(packageName: Bytes, vuln: ObjectJSON): VulnerabilityInfo {
  const vulnerability = pinned(
    new VulnerabilityInfo(
      /* severity */ letters("moderate"),
      /* title */ letters("Vulnerability found"),
      /* url */ NOTHING,
      /* vulnerableVersions */ NOTHING,
      /* id */ NOTHING,
      kept(packageName),
    ),
  );
  for (const item of vuln.properties()) {
    const { key: fieldName, value: x } = item;
    if (x.kind === JsonValueKind.String) {
      const valStr = x.value;
      let field: Aim<Bytes>;
      if (isText(fieldName, "severity")) field = new ToSeverityOfVulnerabilityInfo(vulnerability);
      else if (isText(fieldName, "title")) field = new ToTitleOfVulnerabilityInfo(vulnerability);
      else if (isText(fieldName, "url")) field = new ToUrlOfVulnerabilityInfo(vulnerability);
      else if (isText(fieldName, "vulnerable_versions")) field = new ToVulnerableVersionsOfVulnerabilityInfo(vulnerability);
      else if (isText(fieldName, "id")) field = new ToIdOfVulnerabilityInfo(vulnerability);
      else continue;
      aim<Bytes>(field, kept(valStr));
    } else if (x.kind === JsonValueKind.Number) {
      const num = x.value;
      if (isText(fieldName, "id")) {
        const buffer = pinned(Buf.ofText(String(u64OfFloat(num))));
        vulnerability.id = buffer.bytes();
      }
    }
  }
  return vulnerability.moved();
}

function findDependencyPaths(
  targetPackage: Bytes,
  dependencyTree: Pinned<StringHashMap<Pinned<Vec<Bytes>>, Vec<Pinned<Vec<Bytes>>>, typeof OfBytes3>>,
  pm: PackageManager,
): Vec<Pinned<Vec<Bytes>>> {
  const paths = pinned(new Vec<Pinned<Vec<Bytes>>>());
  const rootId = pm.rootPackageId.get(pm.lockfile, pm.workspaceNameHash);
  const packages = pm.lockfile.packages;
  const dependencies = pm.lockfile.buffers.dependencies.all();
  const buf = pm.lockfile.buffers.stringBytes.bytes();
  const pkgNames = multiArrayListItemsName(packages);
  const pkgResolutions = multiArrayListItemsResolution(packages);
  const pkgDeps = multiArrayListItemsDependencies(packages);
  const depSlice = pkgDeps[rootId].get(dependencies);
  const count = Math.min(pkgResolutions.length, pkgDeps.length);
  const count2 = Math.min(count, pkgNames.length);
  const workspaces = pinned(new Vec<[Bytes, Lasting<Pinned<Dependency>[]>]>());
  for (let i = 0; i < count2; i++) {
    const resolution = pkgResolutions[i];
    const pkgDep = pkgDeps[i];
    const semverStringString = pkgNames[i];
    if (resolution.tag !== TAG_Workspace) continue;
    workspaces.push([stringSlice(semverStringString, buf), pkgDep.get(dependencies)]);
  }
  const dependsOn = (deps: Lasting<Pinned<Dependency>[]>, name: Bytes): boolean => deps.some(x => isSame(stringSlice(x.name, buf), name));
  const workspacePrefix = (workspaceName: Bytes): Bytes => {
    const buffer = pinned(Buf.ofText(`workspace:${asUtf8(workspaceName)}`));
    return buffer.bytes();
  };
  if (dependsOn(depSlice, targetPackage)) paths.push(vecOf([kept(targetPackage)]));
  for (const [workspaceName, workspaceDeps] of workspaces.all()) {
    if (dependsOn(workspaceDeps, targetPackage)) paths.push(vecOf([workspacePrefix(workspaceName), kept(targetPackage)]));
  }
  const queue = pinned(VecDeque.default<Bytes>());
  const visited = pinned(StringHashMap.default2<true, typeof OfBytes3>(OfBytes3));
  const parentMap = pinned(StringHashMap.default2<Bytes, typeof OfBytes3>(OfBytes3));
  const dependents = dependencyTree.inner.get(targetPackage);
  if (dependents !== null) {
    for (const dependent of dependents.all()) {
      queue.all.push(kept(dependent));
      parentMap.put<typeof OfBytes3>(dependent, kept(targetPackage));
    }
  }
  for (;;) {
    const current = queue.popFrontVec();
    if (current === null) break;
    if (visited.inner.containsKeyBytes(current)) continue;
    visited.putTrue(current, true);
    const found =
      workspaces.all().find(([, workspaceDeps]) => {
        return dependsOn(workspaceDeps, current);
      }) ?? null;
    const workspaceNameForDep = found !== null ? found[0] : null;
    if (dependsOn(depSlice, current) || workspaceNameForDep !== null) {
      const path = pinned(new Vec<Bytes>());
      let trace = current;
      const seenInTrace = pinned(StringHashMap.default2<true, typeof OfBytes3>(OfBytes3));
      // Walks dependent → dependency.
      while (!seenInTrace.inner.containsKeyBytes(trace)) {
        path.push(kept(trace));
        seenInTrace.putTrue(trace, true);
        const parent = parentMap.inner.get(trace);
        if (parent !== null) trace = kept(parent);
        else break;
      }
      if (workspaceNameForDep !== null) path.insert(0, workspacePrefix(workspaceNameForDep));
      paths.push(path);
    } else {
      const dependents = dependencyTree.inner.get(current);
      if (dependents !== null) {
        for (const dependent of dependents.all()) {
          if (!visited.inner.containsKeyBytes(dependent)) {
            queue.all.push(kept(dependent));
            parentMap.put<typeof OfBytes3>(dependent, kept(current));
          }
        }
      }
    }
  }
  return paths.moved();
}

function keepVulnerability(
  vulnerability: Pinned<VulnerabilityInfo>,
  auditLevel: AuditLevel | null,
  ignoreList: Lasting<Bytes[]>,
  stats: Pinned<AuditStats>,
): boolean {
  if (auditLevel !== null && !auditLevelShouldIncludeSeverity(auditLevel, vulnerability.severity)) {
    stats.belowLevel = (stats.belowLevel + 1) >>> 0;
    return false;
  }
  const ignored = ignoreList.some(x => isSame(vulnerability.id, x) || indexOf(vulnerability.url, x) !== null);
  if (ignored) stats.ignored = (stats.ignored + 1) >>> 0;
  return !ignored;
}

function toAdvisory(vulnerability: Pinned<VulnerabilityInfo>): Advisory {
  "use inline";
  const i = indexOf(vulnerability.url, letters("GHSA-"));
  return new Advisory(
    vulnerability.packageName,
    vulnerability.vulnerableVersions,
    i !== null ? kept(vulnerability.url.subarray(i)) : vulnerability.id,
  );
}

function collectVulnerabilities(
  responseText: Bytes,
  auditLevel: AuditLevel | null,
  ignoreList: Lasting<Bytes[]>,
  stats: Pinned<AuditStats>,
): Vec<Pinned<VulnerabilityInfo>> {
  // An empty body (also from a 204 or 304) does not mean "no advisories", even though the parser
  // would read it as `{}`.
  if (trimAscii(responseText).length === 0) throw new ThrownSkipReason({ kind: SkipReasonKind.Empty });
  const source = pinned(Source.initPathString(letters("audit-response.json"), responseText));
  const log = Log.init();
  const parsed = ParsedJson.parseJson(source, log);
  if (parsed instanceof ThrownParsersErrorError) throw new ThrownSkipReason({ kind: SkipReasonKind.NotJson });
  // The bulk endpoint responds with `{ [package name]: Advisory[] }`. Any other response doesn't
  // count as a clean audit.
  const data = parsed.root.data;
  if (data.kind !== DataKind.EObjectJSON) throw new ThrownSkipReason({ kind: SkipReasonKind.NotAdvisories });
  const obj = data.value;
  const vulnerabilities = pinned(new Vec<Pinned<VulnerabilityInfo>>());
  for (const item of storeRefGet2<ObjectJSON>(obj).properties()) {
    const packageName = item.key;
    const arr = jsonValueAsArray(item.value);
    if (arr === null) throw new ThrownSkipReason({ kind: SkipReasonKind.NotAdvisories });
    for (const vuln of arr.items()) {
      const vulnObj = jsonValueAsObject(vuln);
      if (vulnObj === null) throw new ThrownSkipReason({ kind: SkipReasonKind.NotAdvisories });
      const vulnerability = pinned(parseVulnerability(packageName, vulnObj));
      if (keepVulnerability(vulnerability, auditLevel, ignoreList, stats)) vulnerabilities.push(vulnerability);
    }
  }
  return vulnerabilities.moved();
}

class VulnCounts implements Value {
  constructor(
    public low: u32,
    public moderate: u32,
    public high: u32,
    public critical: u32,
  ) {}

  static default(): VulnCounts {
    return new VulnCounts(/* low */ 0, /* moderate */ 0, /* high */ 0, /* critical */ 0);
  }
}

function printSeverity(severity: Bytes): void {
  if (isText(severity, "critical")) {
    if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, "  \u001b[31mcritical\u001b[2m:\u001b[0m");
      return;
    }
    printTo(Destination.Stdout, "  critical:");
    return;
  }
  if (isText(severity, "high")) {
    if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, "  \u001b[31mhigh\u001b[2m:\u001b[0m");
      return;
    }
    printTo(Destination.Stdout, "  high:");
    return;
  }
  if (isText(severity, "low")) {
    if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, "  \u001b[36mlow\u001b[2m:\u001b[0m");
      return;
    }
    printTo(Destination.Stdout, "  low:");
    return;
  }
  if (enableColorFor(Destination.Stdout)) {
    printTo(Destination.Stdout, "  \u001b[33mmoderate\u001b[2m:\u001b[0m");
    return;
  }
  printTo(Destination.Stdout, "  moderate:");
}

function printPackageHeading(name: Bytes, installed: Lasting<Bytes[]>): void {
  const p = name;
  printTintedTo(Destination.Stdout, c => `${c.red}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}`);
  for (let i = 0; i < installed.length; i++) {
    const version = installed[i];
    const separator = i === 0 ? "@" : ", ";
    const p = version;
    printTo(Destination.Stdout, `${separator}${formatted(f => escapeControlCharsFmt_BStr(p, f))}`);
  }
  printTo(Destination.Stdout, `\n`);
}

function printDependencyPath(path: Lasting<Bytes[]>, separator: string): void {
  if (path.length === 0) return;
  const vulnerablePkg = path[path.length - 1];
  const dependents = subarray(path, 0, path.length - 1);
  if (dependents.length === 0) {
    printTintedTo(Destination.Stdout, c => `  ${c.d}(direct dependency)${c.r}\n`);
    return;
  }
  const via = pinned(new Buf());
  for (let i = 0; i < dependents.length; i++) {
    const dependent = dependents[i];
    if (i > 0) {
      via.push(ch(" "));
      via.addText(separator);
      via.push(ch(" "));
    }
    via.add(dependent);
  }
  const p = via.bytes();
  const p2 = vulnerablePkg;
  printTintedTo(
    Destination.Stdout,
    c =>
      `  ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p, f))} ${separator}${c.r} ${c.red}${formatted(f => escapeControlCharsFmt_BStr(p2, f))}${c.r}\n`,
  );
}

function printEnhancedAuditReport(
  responseText: Bytes,
  pm: PackageManager,
  collected: CollectPackagesResult,
  dependencyTree: Pinned<StringHashMap<Pinned<Vec<Bytes>>, Vec<Pinned<Vec<Bytes>>>, typeof OfBytes3>>,
  auditLevel: AuditLevel | null,
  ignoreList: Lasting<Bytes[]>,
  stats: Pinned<AuditStats>,
): u32 {
  const vulnerabilities = caught(
    (): Pinned<Vec<Pinned<VulnerabilityInfo>>> => collectVulnerabilities(responseText, auditLevel, ignoreList, stats),
    ThrownSkipReason,
  );
  if (vulnerabilities instanceof ThrownSkipReason) {
    const reason = vulnerabilities.error;
    reportBadResponse(defaultRegistryHref(pm), reason);
    return 1;
  }
  if (vulnerabilities.length === 0) {
    printNoVulnerabilities(stats, auditLevel);
    return 0;
  }
  const vulnCounts = pinned(VulnCounts.default());
  for (const vulnerability of vulnerabilities.all()) {
    const severity = vulnerability.severity;
    if (isText(severity, "low")) vulnCounts.low = (vulnCounts.low + 1) >>> 0;
    else if (isText(severity, "high")) vulnCounts.high = (vulnCounts.high + 1) >>> 0;
    else if (isText(severity, "critical")) vulnCounts.critical = (vulnCounts.critical + 1) >>> 0;
    else vulnCounts.moderate = (vulnCounts.moderate + 1) >>> 0;
  }
  const total = vulnerabilities.length;
  sortVecBy(vulnerabilities, (a, b) => order(a.packageName, b.packageName));
  const separator = enableAnsiColorsStdout() ? "\xe2\x80\xba" : ">";
  for (const group of chunkByList(vulnerabilities.all(), (a: Pinned<VulnerabilityInfo>, b: Pinned<VulnerabilityInfo>): boolean =>
    isSame(a.packageName, b.packageName),
  )) {
    const packageName = group[0].packageName;
    printPackageHeading(packageName, collected.installedVersions(packageName));
    for (const path of findDependencyPaths(packageName, dependencyTree, pm).all()) printDependencyPath(path.all(), separator);
    for (const vuln of group) {
      if (vuln.title.length === 0) continue;
      printSeverity(vuln.severity);
      const p = vuln.title;
      printTo(Destination.Stdout, ` ${formatted(f => escapeControlCharsFmt_BStr(p, f))}`);
      if (vuln.vulnerableVersions.length !== 0) {
        const versions = vuln.vulnerableVersions;
        printTintedTo(Destination.Stdout, c => ` ${c.d}(${formatted(f => escapeControlCharsFmt_BStr(versions, f))})${c.r}`);
      }
      const p02 = vuln.url;
      printTintedTo(Destination.Stdout, c => ` - ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}\n`);
    }
    printTo(Destination.Stdout, `\n`);
  }
  const p = vulnWord(total);
  printTintedTo(Destination.Stdout, c => `${c.b}${total} ${p}${c.r} (`);
  let hasPrevious: boolean = false;
  if (vulnCounts.critical > 0) {
    const p = vulnCounts.critical;
    printTintedTo(Destination.Stdout, c => `${c.red}${c.b}${p} critical${c.r}`);
    hasPrevious = true;
  }
  if (vulnCounts.high > 0) {
    if (hasPrevious) printTo(Destination.Stdout, ", ");
    const p = vulnCounts.high;
    printTintedTo(Destination.Stdout, c => `${c.red}${p} high${c.r}`);
    hasPrevious = true;
  }
  if (vulnCounts.moderate > 0) {
    if (hasPrevious) printTo(Destination.Stdout, ", ");
    const p = vulnCounts.moderate;
    printTintedTo(Destination.Stdout, c => `${c.yellow}${p} moderate${c.r}`);
    hasPrevious = true;
  }
  if (vulnCounts.low > 0) {
    if (hasPrevious) printTo(Destination.Stdout, ", ");
    const p = vulnCounts.low;
    printTintedTo(Destination.Stdout, c => `${c.cyan}${p} low${c.r}`);
  }
  printTo(Destination.Stdout, `)\n`);
  printTo(Destination.Stdout, `\n`);
  printTintedTo(
    Destination.Stdout,
    c => `  ${c.cyan}bun audit fix${c.r}           ${c.d}upgrade the vulnerable packages within their ranges${c.r}\n`,
  );
  printTintedTo(Destination.Stdout, c => `  ${c.cyan}bun audit fix --latest${c.r}  ${c.d}also cross major versions${c.r}\n`);
  flush();
  return 1;
}

class ThrownSkipReason {
  constructor(readonly error: SkipReason) {}
}
