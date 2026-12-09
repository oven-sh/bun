"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isText } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { displayed, formatted, usizeOfFloat } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { letters, subarray, u64 } from "dough";
import { EArray, EObject, type EString } from "../../ast/e.ts";
import { type ArrayIterator, DataKind, Expr, arrayIteratorNext, dataEObject } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import { Indentation, LOC_EMPTY, Log, Source } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import {
  dependencyUrl,
  escapeControlChars,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  escapeControlCharsMultiline,
  escapeControlCharsMultilineFmt,
  forTerminal,
  formatJsonStringUtf8,
  jsonFormatterUTF8OptionsDefault,
  quote,
  size,
  sizeFormatterOptionsDefault,
} from "../../bun-core/fmt.ts";
import { crash } from "../../bun-core/global.ts";
import { withoutTrailingSlash } from "../../bun-core/index.ts";
import { Destination, enableColorFor, err as outputErr, errGeneric, print, printTintedTo, printTo } from "../../bun-core/output.ts";
import { contains, isNpmPackageName } from "../../bun-core/string/immutable.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import { fdIsValid } from "../../bun-core/util.ts";
import { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { vecSlice } from "../../collections/vec-ext.ts";
import { dropAsyncHTTP } from "../../common/members.ts";
import { ownIntoDataStore } from "../../common/traits.ts";
import { Method } from "../../http-types/method.ts";
import { ThrownHttpErrorError, errorErrNameName as httpErrorErrNameName } from "../../http/error.ts";
import { HeaderBuilder } from "../../http/header-builder.ts";
import type { HTTPResponseMetadata } from "../../http/index.ts";
import { splitNameAndVersionOrLatest } from "../../install/dependency.ts";
import {
  ErrorKind as InstallErrorErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorErrNameName,
} from "../../install/error.ts";
import { PackageManifest, responseError } from "../../install/npm.ts";
import { registryRequest } from "../../install/package-manager.ts";
import { scopeForPackageName } from "../../install/package-manager/package-manager-resolution.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { sendWithRetries } from "../../install/retry-timer.ts";
import { ThrownJsPrinterErrorError } from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson } from "../../js-printer/index.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { ThrownParsersErrorError, errorErrNameName as parsersErrorErrNameName } from "../../parsers/error.ts";
import { parseUtf8 } from "../../parsers/json.ts";
import { FileSystem as PathsFileSystem, basename } from "../../paths/index.ts";
import { FileSystem as ResolverFileSystem } from "../../resolver/index.ts";
import { PM_PKG_COMMAND_EMPTY_BRACKETS, pmPkgCommandQuery } from "./pm-pkg-command.ts";
import {
  ErrorKind as RuntimeErrorErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorFromInstallErrorError,
  errorFromJsPrinterErrorError,
  fromError,
} from "../error.ts";
import { SlicedString } from "../../semver/index.ts";
import { type VersionType, versionTypeParse } from "../../semver/version.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { mutexGuardDrop } from "../../threading/mutex.ts";
import { URL } from "../../url/index.ts";

function stringOf(object: Expr, key: Bytes): Bytes | null {
  return object.getStringCloned(key);
}

/** A `--json` failure is one flat object on stdout. */
function printJsonError(error: string, spec: Bytes, property: Bytes | null): void {
  print(`{ "error": "${error}", "version": ${displayed(formatJsonStringUtf8(spec, true))}`);
  if (property !== null) {
    print(`, "property": ${displayed(formatJsonStringUtf8(property, true))}`);
  }
  print(" }\n");
  flush();
}

function toJsonText(value: Expr, source: Pinned<Source>): Buf {
  const printer = pinned(Writer.init(BufferWriter.init()));
  const result = printJson(printer, value, source, new PrintJsonOptions(Indentation.default(), null, false));
  let e: ThrownJsPrinterErrorError;
  if (result instanceof ThrownJsPrinterErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromJsPrinterErrorError(e.error));
  }
  return Buf.of(printer.ctx.getWritten());
}

export function view(manager: PackageManager, spec_: Bytes, fields: Lasting<Bytes[]>, jsonOutput: boolean): void {
  let str: Bytes;
  block: {
    // Extremely best effort.
    if (isText(spec_, ".") || isText(spec_, "")) {
      if (isNpmPackageName(manager.rootPackageJsonNameAtTimeOfInit)) {
        str = manager.rootPackageJsonNameAtTimeOfInit;
        break block;
      }
      // Try our best to get the package.json name they meant
      // `rootDir` is in the resolver's directory cache, so lookups must hold
      // `entriesMutex`.
      const entriesLock = ResolverFileSystem.get().fs.entriesMutex.lockGuard();
      let hasPackageJson: boolean;
      try {
        hasPackageJson = manager.rootDir.hasComptimeQuery(letters("package.json"));
      } finally {
        mutexGuardDrop(entriesLock);
      }
      if (!hasPackageJson) {
        if (jsonOutput) printJsonError(NO_NAME, spec_, null);
        else errGeneric(NO_NAME);
        exit(1);
      }
      const fd = manager.rootDir.fd;
      if (!!fdIsValid(fd)) {
        const str2 = caught((): Pinned<Buf> => File.readFromFd(fd, letters("package.json")), ThrownSysErrorError);
        if (!(str2 instanceof ThrownSysErrorError)) {
          const str3 = allocSliceCopy2(str2.bytes());
          const source = pinned(Source.initPathString(letters("package.json"), str3));
          const pkgLog = Log.init();
          const pkgJson = parseUtf8(source, pkgLog);
          if (!(pkgJson instanceof ThrownParsersErrorError)) {
            const name = stringOf(pkgJson, letters("name"));
            if (name !== null && name.length !== 0) {
              str = name;
              break block;
            }
          }
        }
      }
      str = basename(PathsFileSystem.instance().getTopLevelDir());
      break block;
    }
    str = spec_;
    break block;
  }
  const parts = splitNameAndVersionOrLatest(str);
  const name = parts[0];
  let version = parts[1];
  const scope = scopeForPackageName(manager, name);
  const href = `${asUtf8(withoutTrailingSlash(scope.url.href))}/${displayed(dependencyUrl(name))}`;
  // Always fetch the full registry manifest, not a specific version
  const url = pinned(URL.parse(bytesNear(href)));
  const authorization = scope.authorization(url);
  const pairs = pinned(vecOf<[Bytes, Bytes]>([[letters("Accept"), letters("application/json")]]));
  if (authorization !== null) pairs.push([letters("Authorization"), authorization.bytes()]);
  const headers = HeaderBuilder.fromPairs(pairs.all());
  const responseBuf = MutableString.init(0x800);
  const headerBuf = headers.content.writtenSlice();
  const href2 = url.href;
  const req = registryRequest(manager, Method.GET, url, headers.entries, headerBuf, NOTHING);
  let reqLives = true;
  try {
    let result: HTTPResponseMetadata | ThrownHttpErrorError;
    try {
      reqLives = false;
      result = sendWithRetries(manager, req, responseBuf);
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownHttpErrorError) {
      const err = result.error;
      outputErr(httpErrorErrNameName(err), "could not send the request to the registry");
      crash();
    }
    const r = result;
    if (r.response.statusCode >= 400) responseError(href2, r, [name, version], responseBuf, false);
    const log = Log.init();
    const source = pinned(Source.initPathString(letters("view.json"), responseBuf.list.bytes()));
    const j = parseUtf8(source, log);
    if (j instanceof ThrownParsersErrorError) {
      const err = j.error;
      outputErr(parsersErrorErrNameName(err), "failed to parse response body as JSON");
      crash();
    }
    if (log.errors > 0) {
      if (log.print(errorWriter()) === null) throw new ThrownRuntimeErrorError(fromError());
      crash();
    }
    // last_modified (not needed for view)
    // etag (not needed for view)
    // public_max_age (not needed for view)
    // is_extended_manifest (view uses application/json Accept header)
    const parse2 = PackageManifest.parse(scope.manifestCacheKey(), log, responseBuf.list.bytes(), name, NOTHING, NOTHING, 0, true);
    if (!(!(parse2 instanceof ThrownInstallErrorError) && parse2 !== null)) {
      if (!(parse2 instanceof ThrownInstallErrorError) && parse2 === null) {
        errGeneric("failed to parse package manifest");
        crash();
      }
      if (!(parse2 instanceof ThrownInstallErrorError)) unreachable();
      const err = parse2.error;
      outputErr(errorErrNameName(err), "failed to parse package manifest");
      exit(1);
    }
    const m = parse2;
    const parsedManifest = m;
    let manifest: Expr;
    let versionsLen: usize;
    block2: {
      let notFound: InstallErrorError = { kind: InstallErrorErrorKind.NoMatchingVersion };
      block3: {
        const versionsObj = j.getObject(letters("versions"));
        if (versionsObj !== null) {
          const versionsEObj = dataEObject(versionsObj.data)!;
          const versions = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(versionsEObj)!.properties);
          versionsLen = versions.length;
          const bySpec = parsedManifest.findBySpec(version);
          if (bySpec instanceof ThrownInstallErrorError) {
            if (
              bySpec instanceof ThrownInstallErrorError &&
              (bySpec.error.kind === InstallErrorErrorKind.DistTagNotFound || bySpec.error.kind === InstallErrorErrorKind.NoMatchingVersion)
            ) {
              const err: InstallErrorError = bySpec.error;
              notFound = err;
              break block3;
            }
            if (!(bySpec instanceof ThrownInstallErrorError)) unreachable();
            const err: InstallErrorError = bySpec.error;
            throw new ThrownRuntimeErrorError(errorFromInstallErrorError(err));
          }
          const wantedVersion = bySpec.version;
          for (const prop of versions) {
            const key = prop.key;
            const versionStr = key !== null ? key.asString() : null;
            if (versionStr === null) continue;
            const slicedVersion = SlicedString.init(versionStr, versionStr);
            const parsedVersion = pinned(versionTypeParse(slicedVersion));
            if (parsedVersion.valid && parsedVersion.version.max().eql(wantedVersion)) {
              const value = prop.value!;
              // The registry controls this value. `Expr.set` below requires an object.
              if (!value.isObject()) {
                errGeneric("failed to parse package manifest: version <b>{}<r> is not an object", [displayed(quote(versionStr))]);
                exit(1);
              }
              version = versionStr;
              manifest = value;
              break block2;
            }
          }
        }
      }
      const isDistTag = notFound.kind === InstallErrorErrorKind.DistTagNotFound;
      if (jsonOutput) {
        const error = isDistTag ? "Dist-tag not found" : "No matching version found";
        printJsonError(error, spec_, null);
      } else if (isDistTag) {
        errGeneric("Package <b>{}<r> with tag <b>{}<r> not found, but package exists", [displayed(quote(name)), displayed(quote(version))]);
        const maxTagsToDisplay = 10;
        const versions = parsedManifest.pkg.distTags.versions.get(parsedManifest.versions);
        const count = Math.min(parsedManifest.pkg.distTags.tags.get(parsedManifest.externalStrings).length, versions.length);
        if (count > 0) {
          printTintedTo(Destination.Stderr, c => `\nTags:${c.r}\n`);
          const versions = parsedManifest.pkg.distTags.versions.get(parsedManifest.versions);
          const externalStrings = parsedManifest.pkg.distTags.tags.get(parsedManifest.externalStrings);
          const count2 = Math.min(externalStrings.length, versions.length);
          const count3 = Math.min(count2, maxTagsToDisplay);
          for (let i = 0; i < count3; i++) {
            const tag = externalStrings[i].slice(parsedManifest.stringBuf);
            const v = versions[i];
            const p = tag;
            const p2 = pinned(v.fmt(parsedManifest.stringBuf));
            printTintedTo(
              Destination.Stderr,
              c => `${c.d}-${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.d}:${c.r} ${displayed(p2)}\n`,
            );
          }
          if (count > maxTagsToDisplay) {
            const p = count - maxTagsToDisplay;
            printTintedTo(Destination.Stderr, c => `  ${c.d}... and ${p} more${c.r}\n`);
          }
        }
      } else {
        errGeneric("No version of <b>{}<r> satisfying <b>{}<r> found", [displayed(quote(name)), displayed(quote(version))]);
        const maxVersionsToDisplay = 5;
        // The newest published versions. Prereleases are only included if nothing else was ever
        // published.
        let allVersions = parsedManifest.releaseVersions();
        if (allVersions.length === 0) allVersions = parsedManifest.prereleaseVersions();
        const startIndex = Math.max(allVersions.length - maxVersionsToDisplay, 0);
        const versionsToDisplay = subarray(allVersions, startIndex);
        if (versionsToDisplay.length !== 0) {
          printTintedTo(Destination.Stderr, c => `\nRecent versions:${c.r}\n`);
          for (const v of versionsToDisplay) {
            const p = pinned(v.fmt(parsedManifest.stringBuf));
            printTintedTo(Destination.Stderr, c => `${c.d}-${c.r} ${displayed(p)}\n`);
          }
          if (startIndex > 0) {
            printTintedTo(Destination.Stderr, c => `  ${c.d}... and ${startIndex} more${c.r}\n`);
          }
        }
      }
      exit(1);
    }
    // Versions are handled specially, because npm normalizes them: only the valid ones, in semver
    // order.
    const versionsObject = j.getObject(letters("versions"));
    if (versionsObject !== null) {
      const versionsEObj = dataEObject(versionsObject.data)!;
      const keys = pinned(roomy<[VersionType<u64>, Bytes, Expr]>(versionsLen));
      for (const prop of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(versionsEObj)!.properties)) {
        const key = prop.key;
        if (key === null) continue;
        const text = key.asString();
        if (text === null) continue;
        const parsed = pinned(versionTypeParse(SlicedString.init(text, text)));
        if (parsed.valid) keys.push([parsed.version.min(), text, key]);
      }
      sortSliceBy<[VersionType<u64>, Bytes, Expr]>(keys.all(), (a, b) => a[0].order(b[0], a[1], b[1]));
      const versionTypes = keys.all();
      const vec = pinned(new Vec<Expr>());
      vec.reserve(versionTypes.length);
      for (const versionType of versionTypes) vec.push(versionType[2]);
      const versionsArray = Expr.init(
        new EArray(
          /* items */ vec.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          /* isSingleLine */ false,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBracketLoc */ LOC_EMPTY,
        ),
        -1,
        ownIntoDataStore,
      );
      const ref = new Ref<Expr>(manifest);
      ref.value = ref.value.set(letters("versions"), versionsArray);
      manifest = ref.value;
    }
    // Like `npm view`, add the package-level fields (`dist-tags`, `time`). The readme is only added
    // on request.
    j.tryForEachProperty((key, given, value) => {
      if (!isText(key, "versions") && (!isText(key, "readme") || fields.length !== 0) && manifest.get(key) === null) {
        const ref = new Ref<Expr>(manifest);
        ref.value = ref.value.set(key, value);
        manifest = ref.value;
      }
    });
    if (fields.length !== 0) {
      const out = pinned(StringArrayHashMap.default2<Expr>());
      for (const field of fields) {
        let result: true | ThrownRuntimeErrorError;
        try {
          pmPkgCommandQuery(manifest, field, out);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownRuntimeErrorError)) throw e;
          result = e;
        }
        if (!!(result instanceof ThrownRuntimeErrorError)) {
          if (
            result instanceof ThrownRuntimeErrorError &&
            result.error.kind === RuntimeErrorErrorKind.InvalidPath &&
            contains(field, letters("[]"))
          ) {
            if (jsonOutput) printJsonError(PM_PKG_COMMAND_EMPTY_BRACKETS, spec_, field);
            else errGeneric(PM_PKG_COMMAND_EMPTY_BRACKETS);
            exit(1);
          }
          if (!(result instanceof ThrownRuntimeErrorError && result.error.kind === RuntimeErrorErrorKind.InvalidPath)) {
            if (!(result instanceof ThrownRuntimeErrorError)) unreachable();
            const err: RuntimeErrorError = result.error;
            throw new ThrownRuntimeErrorError(err);
          }
        }
      }
      const labels = out.inner.getKeys();
      const values = out.inner.getValues<Expr, Vec<Expr>, Expr>();
      if (labels.length === 0) {
        // A field that does not exist is skipped unless there is nothing else to print.
        if (jsonOutput) {
          printJsonError("Property not found", spec_, fields[0]);
        } else {
          for (const field of fields) errGeneric("Property <b>{}<r> not found", [asUtf8(field)]);
        }
        exit(1);
      }
      if (labels.length === 1 && values.length === 1) {
        const value = values[0];
        const data = value.data;
        if (data.kind === DataKind.EString) {
          const eString = data.value;
          // `parseUtf8` always produces UTF-8 strings.
          const slice = storeRefAsPtr<Pinned<EString>>(eString)!.data;
          if (jsonOutput) {
            print(`${displayed(formatJsonStringUtf8(slice, jsonFormatterUTF8OptionsDefault()))}\n`);
          } else {
            print(`${formatted(f => escapeControlCharsMultilineFmt(slice, f))}\n`);
          }
        } else {
          const text = pinned(toJsonText(value, source));
          if (jsonOutput) {
            print(`${asUtf8(text.bytes())}\n`);
          } else {
            print(`${formatted(f => escapeControlCharsMultilineFmt(text.bytes(), f))}\n`);
          }
        }
      } else if (jsonOutput) {
        let object = Expr.init(EObject.default2(), LOC_EMPTY, ownIntoDataStore);
        const count = Math.min(labels.length, values.length);
        for (let i = 0; i < count; i++) {
          const label = labels[i];
          const value = values[i];
          const ref = new Ref<Expr>(object);
          ref.value = ref.value.set(label, value);
          object = ref.value;
        }
        print(`${asUtf8(toJsonText(object, source).bytes())}\n`);
      } else {
        const count = Math.min(labels.length, values.length);
        for (let i = 0; i < count; i++) {
          const label = labels[i];
          const value = values[i];
          print(
            `${formatted(f => escapeControlCharsFmt_BStr(label, f))} = ${formatted(f => escapeControlCharsMultilineFmt(escapeControlCharsMultiline(toJsonText(value, source).bytes()), f))}\n`,
          );
        }
      }
      flush();
      return;
    }
    if (jsonOutput) {
      print(`${asUtf8(toJsonText(manifest, source).bytes())}\n`);
      flush();
      return;
    }
    const string_ = (key: Bytes): Bytes | null => stringOf(manifest, key);
    const pkgName = string_(letters("name")) ?? name;
    const pkgVersion = string_(letters("version")) ?? version;
    // `license` is a string, or the legacy `{ "type": "MIT", "url": ... }`.
    const manifestLicense = manifest.get(letters("license"));
    const bytes = manifestLicense !== null ? (manifestLicense.asString() ?? stringOf(manifestLicense, letters("type"))) : null;
    const license = bytes !== null && bytes.length !== 0 ? bytes : letters("Proprietary");
    const manifestObject = manifest.getObject(letters("dependencies"));
    const dependenciesObject = manifestObject !== null ? dataEObject(manifestObject.data)! : null;
    const x =
      dependenciesObject !== null
        ? vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(dependenciesObject)!.properties)
        : null;
    const dependencies: Lasting<Pinned<Property>[]> = x !== null ? x : [];
    const p = pkgName;
    const p2 = pkgVersion;
    const p3 = license;
    const dependenciesP = dependencies.length;
    const p4 = versionsLen;
    printTintedTo(
      Destination.Stdout,
      c =>
        `${c.b}${c.blue}${c.u}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}${c.d}@${c.r}${c.blue}${c.b}${c.u}${formatted(f => escapeControlCharsFmt_BStr(p2, f))}${c.r} ${c.d}|${c.r} ${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p3, f))}${c.r} ${c.d}|${c.r} deps${c.d}:${c.r} ${dependenciesP} ${c.d}|${c.r} versions${c.d}:${c.r} ${p4}\n`,
    );
    // Every string printed below comes from the registry, so always pass it through
    // `escapeControlChars`.
    const desc = string_(letters("description"));
    if (desc !== null) {
      const p02 = desc;
      printTo(Destination.Stdout, `${formatted(f => escapeControlCharsFmt_BStr(p02, f))}\n`);
    }
    const hp = string_(letters("homepage"));
    if (hp !== null) {
      const p02 = forTerminal(hp);
      printTintedTo(Destination.Stdout, c => `${c.blue}${formatted(f => escapeControlCharsFmt_RedactedBStr(p02, f))}${c.r}\n`);
    }
    const iter = manifest.getArray(letters("keywords"));
    if (iter !== null) {
      let iter2 = iter;
      const keywords = MutableString.init(64);
      let first: boolean = true;
      for (;;) {
        const ref = new Ref<ArrayIterator>(iter2);
        const m = arrayIteratorNext(ref);
        iter2 = ref.value;
        if (m === null) break;
        const kw = m.asString();
        if (kw !== null) {
          if (!first) keywords.appendSlice(letters(", "));
          else first = false;
          keywords.appendSlice(kw);
        }
      }
      if (keywords.list.length !== 0) {
        const keywords2 = keywords.list.bytes();
        printTintedTo(Destination.Stdout, c => `${c.d}keywords:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(keywords2, f))}\n`);
      }
    }
    const bin = manifest.getObject(letters("bin"));
    if (bin !== null) {
      const bins = pinned(new Buf());
      bin.forEachProperty((key, given, given2) => {
        if (bins.length !== 0) bins.addShort(0x202cn, 2);
        bins.add(key);
      });
      if (bins.length !== 0) {
        const p02 = bins.bytes();
        printTintedTo(Destination.Stdout, c => `${c.d}bin:${c.r} ${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}\n`);
      }
    }
    const deprecated = string_(letters("deprecated"));
    if (deprecated !== null) {
      const deprecated2 = deprecated;
      printTintedTo(
        Destination.Stdout,
        c => `\n${c.red}${c.b}DEPRECATED${c.r} \xe2\x9a\xa0\xef\xb8\x8f  - ${formatted(f => escapeControlCharsFmt_BStr(deprecated2, f))}\n`,
      );
    }
    if (dependencies.length !== 0) {
      const p02 = dependencies.length;
      printTintedTo(Destination.Stdout, c => `\n${c.b}dependencies${c.r}${c.d} (${p02}):${c.r}\n`);
    }
    for (const prop of dependencies) {
      const key = prop.key;
      const tag = key !== null ? key.asString() : null;
      const expr = prop.value;
      const depVersion = expr !== null ? expr.asString() : null;
      if (!(tag !== null && depVersion !== null)) continue;
      const p02 = tag;
      const p12 = forTerminal(depVersion);
      printTintedTo(
        Destination.Stdout,
        c =>
          `- ${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_RedactedBStr(p12, f))}\n`,
      );
    }
    const dist = manifest.getObject(letters("dist"));
    if (dist !== null) {
      printTintedTo(Destination.Stdout, c => `\n${c.d}${c.r}${c.b}dist${c.r}\n`);
      const t = stringOf(dist, letters("tarball"));
      if (t !== null) {
        const p02 = forTerminal(t);
        printTintedTo(
          Destination.Stdout,
          c => ` ${c.d}.${c.r}tarball${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_RedactedBStr(p02, f))}\n`,
        );
      }
      const s = stringOf(dist, letters("shasum"));
      if (s !== null) {
        const s2 = s;
        printTintedTo(
          Destination.Stdout,
          c => ` ${c.d}.${c.r}shasum${c.r}${c.d}:${c.r} ${c.green}${formatted(f => escapeControlCharsFmt_BStr(s2, f))}${c.r}\n`,
        );
      }
      const i = stringOf(dist, letters("integrity"));
      if (i !== null) {
        const i2 = i;
        printTintedTo(
          Destination.Stdout,
          c => ` ${c.d}.${c.r}integrity${c.r}${c.d}:${c.r} ${c.green}${formatted(f => escapeControlCharsFmt_BStr(i2, f))}${c.r}\n`,
        );
      }
      const u = dist.getNumber(letters("unpackedSize"));
      if (u !== null) {
        const p02 = size(usizeOfFloat(u[0]), sizeFormatterOptionsDefault());
        printTintedTo(Destination.Stdout, c => ` ${c.d}.${c.r}unpackedSize${c.r}${c.d}:${c.r} ${c.blue}${displayed(p02)}${c.r}\n`);
      }
    }
    const tagsObj = j.getObject(letters("dist-tags"));
    if (tagsObj !== null) {
      printTintedTo(Destination.Stdout, c => `\n${c.b}dist-tags${c.r}${c.d}:${c.r}\n`);
      for (const prop of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(
        storeRefAsPtr<EObject>(dataEObject(tagsObj.data)!)!.properties,
      )) {
        const key = prop.key;
        const tag = key !== null ? key.asString() : null;
        const expr = prop.value;
        const val = expr !== null ? expr.asString() : null;
        if (!(tag !== null && val !== null)) continue;
        const tagFmt = tag;
        const valFmt = val;
        if (isText(tag, "latest")) {
          printTintedTo(
            Destination.Stdout,
            c =>
              `${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(tagFmt, f))}${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(valFmt, f))}\n`,
          );
        } else if (isText(tag, "beta")) {
          printTintedTo(
            Destination.Stdout,
            c =>
              `${c.blue}${formatted(f => escapeControlCharsFmt_BStr(tagFmt, f))}${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(valFmt, f))}\n`,
          );
        } else if (enableColorFor(Destination.Stdout)) {
          printTo(
            Destination.Stdout,
            `\u001b[35m${formatted(f => escapeControlCharsFmt_BStr(tagFmt, f))}\u001b[0m\u001b[2m:\u001b[0m ${formatted(f => escapeControlCharsFmt_BStr(valFmt, f))}\n`,
          );
        } else {
          printTo(
            Destination.Stdout,
            `${formatted(f => escapeControlCharsFmt_BStr(tagFmt, f))}: ${formatted(f => escapeControlCharsFmt_BStr(valFmt, f))}\n`,
          );
        }
      }
    }
    const jsonIter = j.getArray(letters("maintainers"));
    if (jsonIter !== null) {
      let iter = jsonIter;
      printTintedTo(Destination.Stdout, c => `\nmaintainers${c.r}${c.d}:${c.r}\n`);
      for (;;) {
        const ref = new Ref<ArrayIterator>(iter);
        const m = arrayIteratorNext(ref);
        iter = ref.value;
        if (m === null) break;
        const nm = escapeControlChars(stringOf(m, letters("name")) ?? NOTHING);
        const em = escapeControlChars(stringOf(m, letters("email")) ?? NOTHING);
        if (em.length !== 0) {
          printTintedTo(
            Destination.Stdout,
            c =>
              `${c.d}-${c.r} ${formatted(f => escapeControlCharsFmt_BStr(nm, f))} ${c.d}<${formatted(f => escapeControlCharsFmt_BStr(em, f))}>${c.r}\n`,
          );
        } else if (nm.length !== 0) {
          printTintedTo(Destination.Stdout, c => `${c.d}-${c.r} ${formatted(f => escapeControlCharsFmt_BStr(nm, f))}\n`);
        }
      }
    }
    const timeObj = j.getObject(letters("time"));
    if (timeObj !== null) {
      const time = (key: Bytes): Bytes | null => stringOf(timeObj, key);
      // TODO: use a relative time formatter
      const publishedTime = time(pkgVersion) ?? time(letters("modified"));
      if (publishedTime !== null) {
        const publishedTime2 = publishedTime;
        printTintedTo(
          Destination.Stdout,
          c => `\n${c.b}Published${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(publishedTime2, f))}\n`,
        );
      }
    }
    return;
  } finally {
    if (reqLives) dropAsyncHTTP(req);
  }
}

const NO_NAME: string = "no package name given and no package.json found";
