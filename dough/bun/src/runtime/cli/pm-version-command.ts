"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isAsciiDigit, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { maxU64 } from "../../../rust/integers.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, u64, wrapU64 } from "dough";
import type { EString } from "../../ast/e.ts";
import { type Data, DataKind, type Expr, dataEObjectMut } from "../../ast/expr.ts";
import { Source } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { trim } from "../../bun-alloc/index.ts";
import { PATH } from "../../bun-core/env-var.ts";
import { ThrownParseIntError, escapeControlCharsFmt_BStr, parseUnsigned } from "../../bun-core/fmt.ts";
import { package_json_version_with_sha } from "../../bun-core/global.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import { Destination, err as outputErr, errGeneric, errSys, print, printTintedTo } from "../../bun-core/output.ts";
import { immutableIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { fdCwd } from "../../bun-core/util.ts";
import { u64TryFromWide } from "../../common/answers.ts";
import { initGlobal } from "../../event-loop/event-loop-timer.ts";
import { envMut } from "../../install/package-manager.ts";
import { LogLevel, doRunScripts } from "../../install/package-manager/package-manager-options.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { ThrownJsPrinterErrorError, errorName as jsPrinterErrorErrorName } from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson } from "../../js-printer/index.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownParsersErrorError, errorName as parsersErrorErrorName } from "../../parsers/error.ts";
import { JSONOptions, type JsonResult, PACKAGE_JSON_OPTS, parsePackageJsonUtf8, parsePackageJsonUtf8WithOpts } from "../../parsers/json.ts";
import { ancestors } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { runCommandRunLifecycleScriptForeground } from "./run-command.ts";
import { SlicedString } from "../../semver/index.ts";
import { VersionType as VersionVersionType } from "../../semver/version.ts";
import { ThrownSpawnErrorError, errorErrNameName, errorName as spawnErrorErrorName } from "../../spawn/error.ts";
import { Options, type Result, StatusKind, type SyncStdio, SyncStdioKind, spawn } from "../../spawn/process.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { existsAt, existsZ } from "../../sys/index.ts";
import { which } from "../../which/index.ts";

const enum VersionType {
  Patch,
  Minor,
  Major,
  Prepatch,
  Preminor,
  Premajor,
  Prerelease,
  Specific,
  FromGit,
}

function versionTypeFromString(str: Bytes): VersionType | null {
  if (isText(str, "patch")) return VersionType.Patch;
  if (isText(str, "minor")) return VersionType.Minor;
  if (isText(str, "major")) return VersionType.Major;
  if (isText(str, "prepatch")) return VersionType.Prepatch;
  if (isText(str, "preminor")) return VersionType.Preminor;
  if (isText(str, "premajor")) return VersionType.Premajor;
  if (isText(str, "prerelease")) return VersionType.Prerelease;
  if (isText(str, "from-git")) return VersionType.FromGit;
  return null;
}

/**
 * A version as node-semver stores it: the prerelease is split at its dots, and the build metadata
 * is dropped.
 */
class VersionCommandVersion implements Value {
  constructor(
    public major: u64,
    public minor: u64,
    public patch: u64,
    readonly prerelease: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  /** Does what node-semver's `semver.parse(semver.clean(text), { loose: true })` does. */
  static parse(text: Bytes): Pinned<VersionCommandVersion> | null {
    const version = VersionVersionType.parseExact(SlicedString.init(text, text));
    if (version === null) return null;
    if (maxU64(maxU64(version.major, version.minor), version.patch) > VERSION_MAX_SAFE_INTEGER) return null;
    const major = version.major;
    const minor = version.minor;
    const patch = version.patch;
    const prerelease = version.tag.pre.slice(text);
    let bufs: Pinned<Vec<Pinned<Buf>>>;
    if (prerelease.length === 0) {
      bufs = new Vec<Pinned<Buf>>();
    } else {
      const identifiers = VersionCommandVersion.identifiers(prerelease);
      if (identifiers === null) return null;
      bufs = identifiers;
    }
    return new VersionCommandVersion(major, minor, patch, /* prerelease */ bufs.moved());
  }

  /**
   * Splits a prerelease into its dot-separated identifiers. Returns `null` if one of them is
   * empty or has a character that semver does not allow.
   */
  static identifiers(prerelease: Bytes): Pinned<Vec<Pinned<Buf>>> | null {
    const iterator = split(prerelease, letters("."));
    const all = pinned(new Vec<Pinned<Buf>>());
    let found: boolean = true;
    for (let identifier = iterator.iteratorNext(); identifier !== null; identifier = iterator.iteratorNext()) {
      let isValid2 = identifier.length !== 0;
      if (isValid2) {
        let holds: boolean = true;
        for (const item of identifier) {
          let holds2: boolean;
          switch (item) {
            case 48:
            case 49:
            case 50:
            case 51:
            case 52:
            case 53:
            case 54:
            case 55:
            case 56:
            case 57:
            case 97:
            case 98:
            case 99:
            case 100:
            case 101:
            case 102:
            case 103:
            case 104:
            case 105:
            case 106:
            case 107:
            case 108:
            case 109:
            case 110:
            case 111:
            case 112:
            case 113:
            case 114:
            case 115:
            case 116:
            case 117:
            case 118:
            case 119:
            case 120:
            case 121:
            case 122:
            case 65:
            case 66:
            case 67:
            case 68:
            case 69:
            case 70:
            case 71:
            case 72:
            case 73:
            case 74:
            case 75:
            case 76:
            case 77:
            case 78:
            case 79:
            case 80:
            case 81:
            case 82:
            case 83:
            case 84:
            case 85:
            case 86:
            case 87:
            case 88:
            case 89:
            case 90:
            case 45:
              holds2 = true;
              break;
            default:
              holds2 = false;
          }
          if (!holds2) {
            holds = false;
            break;
          }
        }
        isValid2 = holds;
      }
      let buf: Pinned<Buf> | null;
      if (isValid2) {
        const number = VersionCommandVersion.number(identifier);
        buf = number !== null ? Buf.ofText(String(number)) : Buf.of(identifier);
      } else {
        buf = null;
      }
      if (buf !== null) all.push(buf);
      if (buf === null) {
        found = false;
        break;
      }
    }
    return found ? all : null;
  }

  /**
   * Like node-semver, treats an identifier made of digits as a number only if it is below
   * `Number.MAX_SAFE_INTEGER`. A larger one is treated as a string.
   */
  static number(identifier: Bytes): u64 | null {
    "use inline";
    const result: u64 | null = orNull(() => parseUnsigned<u64>(identifier, 10, u64TryFromWide), ThrownParseIntError);
    return result !== null && result < VERSION_MAX_SAFE_INTEGER ? result : null;
  }

  /**
   * Does what node-semver's `semver.inc(self, release, preid)` does. Returns `null` if `preid`
   * is not a valid prerelease.
   */
  increment(this: Pinned<VersionCommandVersion>, release: VersionType, preid: Bytes): Pinned<VersionCommandVersion> | null {
    // Bumping a prerelease of x.0.0, x.y.0, or x.y.z gives that release, not the one after it.
    const isRelease = this.prerelease.length === 0;
    switch (release) {
      case VersionType.Major:
      case VersionType.Premajor:
        if ((release as VersionType) === VersionType.Premajor || isRelease || this.minor !== 0n || this.patch !== 0n)
          this.major = wrapU64(this.major + 1n);
        this.minor = 0n;
        this.patch = 0n;
        break;
      case VersionType.Minor:
      case VersionType.Preminor:
        if ((release as VersionType) === VersionType.Preminor || isRelease || this.patch !== 0n) this.minor = wrapU64(this.minor + 1n);
        this.patch = 0n;
        break;
      case VersionType.Patch:
      case VersionType.Prerelease:
        if (!isRelease) break;
        this.patch = wrapU64(this.patch + 1n);
        break;
      case VersionType.Prepatch:
        this.patch = wrapU64(this.patch + 1n);
        break;
      default:
        return this;
    }
    if ((release as VersionType) !== VersionType.Prerelease) this.prerelease.length = 0;
    if (release === VersionType.Major || release === VersionType.Minor || release === VersionType.Patch) return this;
    const all = this.prerelease.all();
    let lastNumber: [u64, Pinned<Buf>] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const f = (identifier: Pinned<Buf>): [u64, Pinned<Buf>] | null => {
        const number2 = VersionCommandVersion.number(identifier.bytes());
        if (number2 === null) return null;
        return [number2, identifier];
      };
      const buf = f(all[i]);
      if (buf !== null) {
        lastNumber = buf;
        break;
      }
    }
    if (lastNumber !== null) {
      const [number, identifier] = lastNumber;
      identifier.become(Buf.ofText(String(wrapU64(number + 1n))));
    } else {
      this.prerelease.push(Buf.ofText("0"));
    }
    if (preid.length !== 0) {
      if (VersionCommandVersion.identifiers(preid) === null) return null;
      // `preid` is parsed strictly, so `01` is invalid. Only the current version is parsed
      // loosely, where `01` means 1.
      const iterator = split(preid, letters("."));
      let holds: boolean = false;
      for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
        if (it.length > 1 && it[0] === ch("0") && it.every(x => isAsciiDigit(x))) {
          holds = true;
          break;
        }
      }
      if (holds) return null;
      const first = this.prerelease.room[0].bytes();
      const firstNumber = VersionCommandVersion.number(first);
      const preid2 = VersionCommandVersion.number(preid);
      const isSameName = firstNumber !== null && preid2 !== null ? firstNumber === preid2 : isSame(first, preid);
      const second: Pinned<Buf> | null = 1 < this.prerelease.length ? this.prerelease.room[1] : null;
      if (!isSameName || !(second !== null && second.bytes().every(x => isAsciiDigit(x))))
        this.prerelease.become(vecOf([Buf.of(preid), Buf.ofText("0")]));
    }
    return this;
  }

  toBytes(this: Pinned<VersionCommandVersion>): Buf {
    const bytes = pinned(fmtBytes(`${this.major}.${this.minor}.${this.patch}`));
    if (this.prerelease.length !== 0) {
      bytes.push(ch("-"));
      const all = pinned(new Buf());
      let isFirst = true;
      for (const item of this.prerelease.all()) {
        if (!isFirst) all.push(ch("."));
        isFirst = false;
        all.add(item.bytes());
      }
      bytes.add(all.bytes());
    }
    return bytes.moved();
  }
}

/**
 * The largest major, minor, or patch number that node-semver accepts:
 * https://github.com/npm/node-semver/blob/v7.7.2/classes/semver.js#L50-L60
 */
const VERSION_MAX_SAFE_INTEGER: u64 = 0x1fffffffffffffn; // (1n << 53) - 1n

export function pmVersionCommandExec(ctx: ContextData, pm: PackageManager, positionals: Lasting<Bytes[]>, originalCwd: Bytes): void {
  "use tool";
  const packageJsonDir = pinned(pmVersionCommandFindPackageDir(originalCwd));
  if (positionals.length <= 1) {
    pmVersionCommandShowHelp(ctx, pm, packageJsonDir.bytes());
    return;
  }
  const [versionType, newVersion] = pmVersionCommandParseVersionArgument(positionals[1]);
  // Bun's shell runs the scripts with the global `MiniEventLoop`'s environment, which only
  // the first `initGlobal` call sets. On Windows, spawning git would otherwise be that call.
  initGlobal(envMut(pm));
  pmVersionCommandVerifyGit(packageJsonDir.bytes(), pm);
  const packageJsonPath = pinned(GenericPath.fromParts([packageJsonDir.bytes(), letters("package.json")]));
  const c = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), packageJsonPath.asSlice()), ThrownSysErrorError);
  if (c instanceof ThrownSysErrorError) {
    const err = c.error;
    errGeneric("Failed to read package.json: {}", [asUtf8(err.getName())]);
    exit(1);
  }
  const packageJsonSource = pinned(Source.initPathString(packageJsonPath.asSlice(), c.bytes()));
  let r: JsonResult | ThrownParsersErrorError;
  const packageJsonUtf8WithOpts = parsePackageJsonUtf8WithOpts(
    new JSONOptions(
      PACKAGE_JSON_OPTS.allowComments,
      PACKAGE_JSON_OPTS.allowTrailingCommas,
      PACKAGE_JSON_OPTS.ignoreLeadingEscapeSequences,
      /* jsonWarnDuplicateKeys */ false,
      PACKAGE_JSON_OPTS.wasOriginallyMacro,
      /* guessIndentation */ true,
      PACKAGE_JSON_OPTS.recordValueLocs,
    ),
    packageJsonSource,
    ctx.logMut(),
  );
  r = packageJsonUtf8WithOpts;
  if (r instanceof ThrownParsersErrorError) {
    const err = r.error;
    errGeneric("Failed to parse package.json: {}", [parsersErrorErrorName(err)]);
    exit(1);
  }
  let json = r.root;
  if (json.data.kind !== DataKind.EObject) {
    errGeneric("Failed to parse package.json: root must be an object");
    exit(1);
  }
  const dryRun = pm.options.dryRun;
  const expr = doRunScripts(pm.options.do_) && !dryRun ? json.get(letters("scripts")) : undefined;
  const scripts: Expr | null = expr !== undefined ? expr : null;
  const expr2: Expr | null = scripts !== null ? ((scripts.data as Data).kind === DataKind.EObject ? scripts : null) : null;
  const silent = pm.options.logLevel === LogLevel.Silent;
  const runScript = (name: Bytes): void => {
    const script: Expr | null = expr2 !== null ? expr2.get(name) : null;
    const scriptCommand: Bytes | null = script !== null ? script.asString() : null;
    if (scriptCommand === null) return;
    runCommandRunLifecycleScriptForeground(ctx, scriptCommand, name, packageJsonDir.bytes(), envMut(pm), silent);
  };
  const jsonLetters = json.get(letters("version"));
  const data: Data | null = jsonLetters !== null ? jsonLetters.data : null;
  const currentVersion: Bytes | null =
    data !== null && data.kind === DataKind.EString ? storeRefAsPtr<Pinned<EString>>(data.value)!.data : null;
  const newVersionStr = pinned(
    pmVersionCommandCalculateNewVersion(
      currentVersion ?? letters("0.0.0"),
      versionType,
      newVersion !== null ? newVersion.bytes() : null,
      pm.options.preid,
      packageJsonDir.bytes(),
    ),
  );
  if (currentVersion !== null) {
    if (!pm.options.allowSameVersion && isSame(currentVersion, newVersionStr.bytes())) {
      errGeneric("version not changed: package.json is already at {}. Pass --allow-same-version to allow this", [asUtf8(currentVersion)]);
      exit(1);
    }
  }
  if (dryRun) {
    print(`v${asUtf8(newVersionStr.bytes())}\n`);
    flush();
    return;
  }
  // `npm version` sets these variables for `preversion`, `version`, and `postversion`.
  const letters2 = json.get(letters("name"));
  const name: Bytes | null = letters2 !== null ? letters2.asString() : null;
  const variables: Lasting<[Bytes, Bytes | null][]> = [
    [letters("npm_command"), letters("version")],
    [letters("npm_package_json"), packageJsonPath.asSlice()],
    [letters("npm_package_name"), name],
    [letters("npm_package_version"), currentVersion],
    [letters("npm_old_version"), currentVersion ?? letters("0.0.0")],
    [letters("npm_new_version"), newVersionStr.bytes()],
  ];
  for (const [key, value] of variables) if (value !== null) envMut(pm).map.put(key, value);
  runScript(letters("preversion"));
  const ref = new Ref<Data>(json.data);
  const objectMut = dataEObjectMut(ref);
  json = json.withData(ref.value);
  objectMut!.putString(letters("version"), newVersionStr.bytes());
  const bufferWriter = pinned(BufferWriter.init());
  bufferWriter.appendNewline = endsWithText(c.bytes(), "\n");
  const packageJsonWriter = pinned(Writer.init(bufferWriter));
  const packageJsonWriterPrintJson = printJson(
    packageJsonWriter,
    json,
    packageJsonSource,
    new PrintJsonOptions(r.indentation, null, false),
  );
  if (packageJsonWriterPrintJson instanceof ThrownJsPrinterErrorError) {
    const err = packageJsonWriterPrintJson.error;
    errGeneric("Failed to save package.json: {}", [jsPrinterErrorErrorName(err)]);
    exit(1);
  }
  const result2 = failureOf(
    () => File.writeFileFd(fdCwd(), packageJsonPath.asSlice(), packageJsonWriter.ctx.writtenWithoutTrailingZero()),
    ThrownSysErrorError,
  );
  if (result2 instanceof ThrownSysErrorError) {
    const err = result2.error;
    errGeneric("Failed to write package.json: {}", [asUtf8(err.getName())]);
    exit(1);
  }
  envMut(pm).map.put(letters("npm_package_version"), newVersionStr.bytes());
  runScript(letters("version"));
  if (pm.options.gitTagVersion) pmVersionCommandGitCommitAndTag(newVersionStr.bytes(), pm.options.message, packageJsonDir.bytes());
  runScript(letters("postversion"));
  print(`v${asUtf8(newVersionStr.bytes())}\n`);
  flush();
}

function pmVersionCommandFindPackageDir(startDir: Bytes): Buf {
  const iterator = pinned(ancestors(startDir));
  let found: Bytes | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const dir = fdCwd();
    const self = pinned(GenericPath.fromParts([next, letters("package.json")]));
    if (existsAt(dir, self.asSlice())) {
      found = next;
      break;
    }
  }
  return Buf.of(found ?? startDir);
}

function pmVersionCommandVerifyGit(cwd: Bytes, pm: PackageManager): void {
  if (!pm.options.gitTagVersion) return;
  // `.git` is a file, not a directory, in a linked worktree or a submodule.
  const self = pinned(GenericPath.fromParts([cwd, letters(".git")]));
  if (!existsZ(self.asSlice())) {
    pm.options.gitTagVersion = false;
    return;
  }
  if (!pm.options.force && !pmVersionCommandIsGitClean(cwd)) {
    errGeneric("Git working directory not clean.");
    exit(1);
  }
}

function pmVersionCommandParseVersionArgument(arg: Bytes): [VersionType, Pinned<Buf> | null] {
  const vtype = versionTypeFromString(arg);
  if (vtype !== null) return [vtype, null];
  const version = VersionCommandVersion.parse(arg);
  if (version !== null) return [VersionType.Specific, version.toBytes()];
  errGeneric('Invalid version argument: "{}"', [asUtf8(arg)]);
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.blue}note${c.r}${c.d}:${c.r} Valid options: patch, minor, major, prepatch, preminor, premajor, prerelease, from-git, or a specific semver version\n`,
  );
  exit(1);
}

function pmVersionCommandGetCurrentVersion(ctx: ContextData, cwd: Bytes): Pinned<Buf> | null {
  const packageJsonPath = pinned(GenericPath.fromParts([cwd, letters("package.json")]));
  const packageJsonContents: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), packageJsonPath.asSlice()), ThrownSysErrorError);
  if (packageJsonContents === null) return null;
  const packageJsonSource = pinned(Source.initPathString(packageJsonPath.asSlice(), packageJsonContents.bytes()));
  const packageJsonUtf8 = parsePackageJsonUtf8(packageJsonSource, ctx.logMut());
  const expr: Expr | null = packageJsonUtf8 instanceof ThrownParsersErrorError ? null : packageJsonUtf8;
  if (expr === null) return null;
  const jsonLetters = expr.get(letters("version"));
  if (jsonLetters === null) return null;
  const data = jsonLetters.data;
  if (data.kind === DataKind.EString) return Buf.of(storeRefAsPtr<Pinned<EString>>(data.value)!.data);
  return null;
}

function pmVersionCommandShowHelp(ctx: ContextData, pm: PackageManager, cwd: Bytes): void {
  const currentVersion = pmVersionCommandGetCurrentVersion(ctx, cwd);
  const currentVersion2 = currentVersion !== null ? currentVersion.bytes() : letters("1.0.0");
  const p = package_json_version_with_sha;
  printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun pm version${c.r} ${c.d}v${p}${c.r}\n`);
  if (currentVersion !== null) {
    const p02 = currentVersion.bytes();
    printTintedTo(
      Destination.Stdout,
      c => `Current package version: ${c.green}v${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}\n`,
    );
  }
  const preid = pm.options.preid;
  const next = (versionType: VersionType, preid: Bytes): Pinned<Buf> =>
    pmVersionCommandCalculateNewVersion(currentVersion2, versionType, null, preid, cwd);
  const p02 = currentVersion2;
  const all = next(VersionType.Patch, preid);
  const all2 = next(VersionType.Minor, preid);
  const all3 = next(VersionType.Major, preid);
  const all4 = next(VersionType.Prerelease, preid);
  const allP = all.bytes();
  const p2 = all2.bytes();
  const p3 = all3.bytes();
  const p4 = all4.bytes();
  printTintedTo(
    Destination.Stdout,
    c =>
      `\n${c.b}Increment${c.r}:\n  ${c.cyan}patch${c.r}      ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p02, f))} \xe2\x86\x92 ${asUtf8(allP)}${c.r}\n  ${c.cyan}minor${c.r}      ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p02, f))} \xe2\x86\x92 ${asUtf8(p2)}${c.r}\n  ${c.cyan}major${c.r}      ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p02, f))} \xe2\x86\x92 ${asUtf8(p3)}${c.r}\n  ${c.cyan}prerelease${c.r} ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p02, f))} \xe2\x86\x92 ${asUtf8(p4)}${c.r}\n`,
  );
  if (immutableIndexOfChar(currentVersion2, ch("-")) !== null || preid.length !== 0) {
    const p03 = currentVersion2;
    const all = next(VersionType.Prepatch, preid);
    const all2 = next(VersionType.Preminor, preid);
    const all3 = next(VersionType.Premajor, preid);
    const p12 = all.bytes();
    const p22 = all2.bytes();
    const p32 = all3.bytes();
    printTintedTo(
      Destination.Stdout,
      c =>
        `  ${c.cyan}prepatch${c.r}   ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p03, f))} \xe2\x86\x92 ${asUtf8(p12)}${c.r}\n  ${c.cyan}preminor${c.r}   ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p03, f))} \xe2\x86\x92 ${asUtf8(p22)}${c.r}\n  ${c.cyan}premajor${c.r}   ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p03, f))} \xe2\x86\x92 ${asUtf8(p32)}${c.r}\n`,
    );
  }
  const betaPrereleaseVersion = next(VersionType.Prerelease, letters("beta"));
  const p03 = betaPrereleaseVersion.bytes();
  printTintedTo(
    Destination.Stdout,
    c =>
      `  ${c.cyan}from-git${c.r}   ${c.d}Use version from latest git tag${c.r}\n  ${c.blue}1.2.3${c.r}      ${c.d}Set specific version${c.r}\n\n${c.b}Options${c.r}:\n  ${c.cyan}--no-git-tag-version${c.r} ${c.d}Skip git operations${c.r}\n  ${c.cyan}--allow-same-version${c.r} ${c.d}Prevents throwing error if version is the same${c.r}\n  ${c.cyan}--message${c.d}=<val>${c.r}, ${c.cyan}-m${c.r}  ${c.d}Custom commit message, use %s for version substitution${c.r}\n  ${c.cyan}--preid${c.d}=<val>${c.r}        ${c.d}Prerelease identifier (i.e beta \xe2\x86\x92 ${asUtf8(p03)})${c.r}\n  ${c.cyan}--force${c.r}, ${c.cyan}-f${c.r}          ${c.d}Bypass dirty git history check${c.r}\n  ${c.cyan}--dry-run${c.r}            ${c.d}Print the new version without writing, running scripts, or tagging${c.r}\n\n${c.b}Examples${c.r}:\n  ${c.d}$${c.r} ${c.b}${c.green}bun pm version${c.r} ${c.cyan}patch${c.r}\n  ${c.d}$${c.r} ${c.b}${c.green}bun pm version${c.r} ${c.blue}1.2.3${c.r} ${c.cyan}--no-git-tag-version${c.r}\n  ${c.d}$${c.r} ${c.b}${c.green}bun pm version${c.r} ${c.cyan}prerelease${c.r} ${c.cyan}--preid${c.r} ${c.blue}beta${c.r} ${c.cyan}--message${c.r} ${c.blue}"Release beta: %s"${c.r}\n\nMore info: ${c.magenta}https://bun.com/docs/cli/pm#version${c.r}\n`,
  );
  //bun.com/docs/cli/pm#version<r>\n",
  flush();
}

function pmVersionCommandCalculateNewVersion(
  currentStr: Bytes,
  versionType: VersionType,
  specificVersion: Bytes | null,
  preid: Bytes,
  cwd: Bytes,
): Buf {
  if (versionType === VersionType.Specific) return Buf.of(specificVersion!);
  if ((versionType as VersionType) === VersionType.FromGit) return pmVersionCommandGetVersionFromGit(cwd);
  const current = VersionCommandVersion.parse(currentStr);
  if (current === null) {
    errGeneric('Current version "{}" is not a valid semver', [formatted(f => escapeControlCharsFmt_BStr(currentStr, f))]);
    exit(1);
  }
  const next = current.increment(versionType, preid);
  if (next === null) {
    errGeneric('Invalid --preid: "{}"', [asUtf8(preid)]);
    exit(1);
  }
  return next.toBytes();
}

function pmVersionCommandFindGit(cwd: Bytes, usedFor: string): GenericPath<Pinned<HeapBackend>> {
  const gitPath = which(PATH.get() ?? NOTHING, cwd, letters("git"));
  if (gitPath === null) {
    errGeneric("git must be installed to use `bun pm version {}`", [usedFor]);
    exit(1);
  }
  return gitPath.moved();
}

/** Runs `argv` in `cwd` with its stdout buffered. */
function pmVersionCommandSpawnGit(argv: Lasting<Bytes[]>, cwd: Bytes, stderr: SyncStdio): Pinned<Result> | ThrownSysErrorError {
  const all = mappedList<Bytes, Bytes>(argv, item => kept(item));
  return spawn(
    new Options(
      /* stdin */ { kind: SyncStdioKind.Ignore },
      /* stdout */ { kind: SyncStdioKind.Buffer },
      stderr,
      /* ipc */ null,
      kept(cwd),
      /* detached */ false,
      /* argv */ all.moved(),
      /* envp */ null,
      /* argv0 */ null,
    ),
  );
}

function pmVersionCommandIsGitClean(cwd: Bytes): boolean {
  const self = pinned(pmVersionCommandFindGit(cwd, "--git-tag-version"));
  const gitPath = self.asSlice();
  const pinned2 = caught(
    () => pmVersionCommandSpawnGit([gitPath, letters("status"), letters("--porcelain")], cwd, { kind: SyncStdioKind.Ignore }),
    ThrownSpawnErrorError,
  );
  if (!(pinned2 instanceof ThrownSpawnErrorError) && !(pinned2 instanceof ThrownSysErrorError)) {
    return pinned2.isOk() && pinned2.stdout.length === 0;
  }
  if (!(pinned2 instanceof ThrownSpawnErrorError) && pinned2 instanceof ThrownSysErrorError) {
    const err = pinned2.error;
    errSys(err, "Failed to spawn git process");
    exit(1);
  }
  if (!(pinned2 instanceof ThrownSpawnErrorError)) unreachable();
  const err = pinned2.error;
  errGeneric("Failed to spawn git process: {}", [spawnErrorErrorName(err)]);
  exit(1);
}

function pmVersionCommandGetVersionFromGit(cwd: Bytes): Buf {
  const self = pinned(pmVersionCommandFindGit(cwd, "from-git"));
  const gitPath = self.asSlice();
  // Like `npm version from-git`, `--match` skips tags that are not versions, like `nightly`.
  const result = caught(
    () =>
      pmVersionCommandSpawnGit([gitPath, letters("describe"), letters("--tags"), letters("--abbrev=0"), letters("--match=*.*.*")], cwd, {
        kind: SyncStdioKind.Buffer,
      }),
    ThrownSpawnErrorError,
  );
  if (!(!(result instanceof ThrownSpawnErrorError) && !(result instanceof ThrownSysErrorError))) {
    if (!(result instanceof ThrownSpawnErrorError) && result instanceof ThrownSysErrorError) {
      const err = result.error;
      errSys(err, "Git command failed unexpectedly");
      exit(1);
    }
    if (!(result instanceof ThrownSpawnErrorError)) unreachable();
    const err = result.error;
    outputErr(errorErrNameName(err), "Failed to spawn git process");
    exit(1);
  }
  if (!result.isOk()) {
    if (result.stderr.length !== 0) errGeneric("Git error: {}", [asUtf8(trim(result.stderr.bytes(), letters(" \n\r\t")))]);
    else errGeneric("No git tags found");
    exit(1);
  }
  // The version can follow a prefix, as in `v1.2.3` or `name@1.2.3`.
  const tag = trim(result.stdout.bytes(), letters(" \n\r\t"));
  let count = 0;
  for (const item of tag) {
    if (isAsciiDigit(item)) break;
    count++;
  }
  const version = VersionCommandVersion.parse(tag.subarray(count));
  if (version === null) {
    errGeneric('Tag is not a valid version: "{}"', [formatted(f => escapeControlCharsFmt_BStr(tag, f))]);
    exit(1);
  }
  return version.toBytes();
}

/** `git <what>`, which may have exited with a failure. */
function pmVersionCommandRunGit(what: string, argv: Lasting<Bytes[]>, cwd: Bytes): Result {
  const result = caught(() => pmVersionCommandSpawnGit(argv, cwd, { kind: SyncStdioKind.Buffer }), ThrownSpawnErrorError);
  if (!(result instanceof ThrownSpawnErrorError) && !(result instanceof ThrownSysErrorError)) return result.moved();
  if (!(result instanceof ThrownSpawnErrorError) && result instanceof ThrownSysErrorError) {
    const err = result.error;
    errSys(err, "Git {} failed unexpectedly", [what]);
    exit(1);
  }
  if (!(result instanceof ThrownSpawnErrorError)) unreachable();
  const err = result.error;
  errGeneric("Git {} failed: {}", [what, spawnErrorErrorName(err)]);
  exit(1);
}

function pmVersionCommandGitCommitAndTag(version: Bytes, customMessage: Bytes | null, cwd: Bytes): void {
  const self = pinned(pmVersionCommandFindGit(cwd, "--git-tag-version"));
  const gitPath = self.asSlice();
  const staged = pinned(pmVersionCommandRunGit("add", [gitPath, letters("add"), letters("package.json")], cwd));
  if (!staged.isOk()) {
    const status = staged.status;
    const exitCode = status.kind === StatusKind.Exited ? status.value.code : -1;
    errGeneric("Git add failed with exit code {}", [`${exitCode}`]);
    exit(1);
  }
  const tagName = pinned(fmtBytes(`v${asUtf8(version)}`));
  const commitMessage = customMessage !== null ? pinned(replaceOwned(customMessage, letters("%s"), version)) : pinned(tagName.clone());
  if (!pmVersionCommandRunGit("commit", [gitPath, letters("commit"), letters("-m"), commitMessage.bytes()], cwd).isOk()) {
    errGeneric("Git commit failed");
    exit(1);
  }
  if (
    !pmVersionCommandRunGit("tag", [gitPath, letters("tag"), letters("-a"), tagName.bytes(), letters("-m"), tagName.bytes()], cwd).isOk()
  ) {
    errGeneric("Git tag failed");
    exit(1);
  }
}

function fmtBytes(args: string): Buf {
  "use inline";
  const v = pinned(new Buf());
  v.addText(args);
  return v.moved();
}
