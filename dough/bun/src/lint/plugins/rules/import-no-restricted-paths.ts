"use on demand";
"use among threads";
import { Buf, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isText, kept, startsWithText } from "../../../../rust/bytes.ts";
import { Records } from "../../../../rust/records.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { isGlob } from "../../../glob/scan.ts";
import { settings } from "../../ast/index.ts";
import { type Cx, type Report, interpolateText } from "../../context.ts";
import type { Minimatch } from "../../glob.ts";
import { modules as modulesModules } from "../../modules.ts";
import { objectArray, objectOf, objectStr, optionsObject } from "../../options.ts";
import { isExternal, portable, relative, resolve } from "../../paths.ts";
import { globMatches, newGlob } from "../import-minimatch.ts";
import { ResolvedKind, Resolvers } from "../import-resolve.ts";
import { Systems, visit } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Json, JsonKind, jsonAsStr, jsonGet } from "../../../sema/json.ts";

/** Enforce which files can be imported in a given folder. */
export class NoRestrictedPaths implements Value {
  readonly readAt: Inline<Lasting<(Pinned<Vec<Zone>> | null)[]>, 1>;

  get read(): Pinned<Vec<Zone>> | null {
    return this.readAt[0];
  }

  set read(x: Pinned<Vec<Zone>> | null) {
    this.readAt[0] = x;
  }

  constructor(
    readonly zones: Inline<Pinned<Records<ZoneOptions>>>,
    readonly basePath: Bytes | null,
    /** The zones with absolute paths. Every file in a run has the same working directory. */
    read: Pinned<Vec<Zone>> | null,
  ) {
    this.readAt = [read];
  }

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-restricted-paths", Kind.Problem).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoRestrictedPaths {
    const options2 = optionsObject(options, 0);
    const all = objectArray(options2, "zones");
    const records = pinned(new Records<ZoneOptions>());
    records.reserve(all.length);
    for (const item of all) {
      const strings = pinned(stringsOf(jsonGet(item, letters("target"))));
      const stringsOf2 = pinned(stringsOf(jsonGet(item, letters("from"))));
      const stringsOf3 = pinned(stringsOf(jsonGet(item, letters("except"))));
      const message = objectStr(objectOf(item), "message");
      records.push(
        new ZoneOptions(
          /* target */ strings.moved(),
          /* from */ stringsOf2.moved(),
          /* except */ stringsOf3.moved(),
          message === null || (message !== null && message === "") ? "" : [" ", message].join(""),
        ),
      );
    }
    const str2 = objectStr(options2, "basePath");
    return new NoRestrictedPaths(records.moved(), str2 !== null && str2 !== "" ? bytesNear(str2) : null, null);
  }

  start(this: Pinned<NoRestrictedPaths>, file: File): Pinned<Vec<u32>> | null {
    const fileModules = modulesModules(file);
    if (!(fileModules !== null && !isText(file.path, "<text>"))) return null;
    makeOnce(this.readAt, 0, () => {
      const cwd = fileModules.cwd();
      const path = this.basePath;
      const basePath = path !== null ? pinned(resolve(cwd, path)) : pinned(Buf.of(cwd));
      const all = this.zones.all();
      const vec = pinned(new Vec<Zone>());
      vec.reserve(all.length);
      for (const item of all) vec.push(Zone.new(item, basePath.bytes()));
      return vec;
    });
    const zones = this.readAt[0]!;
    const filename = pinned(portable(file.path, file.path));
    const all = zones.all();
    const count = all.length;
    const matching = pinned(new Vec<u32>(64));
    for (let item = 0; item < count; item++) {
      const zone = all[item];
      if (!zone.target.all().some(x => targetHas(x, filename.bytes()))) continue;
      matching.push(item);
    }
    return matching.length !== 0 ? matching : null;
  }

  finish(this: Pinned<NoRestrictedPaths>, cx: Pinned<Cx<Pinned<NoRestrictedPaths>, Pinned<Vec<u32>>>>): void {
    const file = cx.base.file;
    const zones = this.readAt[0];
    if (zones === null) return;
    const resolvers = Resolvers.of(settings(file));
    const modules = modulesModules(file);
    if (!(resolvers !== null && modules !== null)) return;
    const cwd = modules.cwd();
    const systems = pinned(new Systems(true, true, false));
    for (const visited of visit(file, systems).all()) {
      const resolve = resolvers.resolve(file, visited.specifier, visited.isRequire);
      if (resolve.kind !== ResolvedKind.File) continue;
      const found = resolve.value;
      const report = (message: Message): Pinned<Report> => cx.report(visited.source, message).data("importPath", visited.specifier);
      for (const zone of cx.state.all()) {
        if (zone >= zones.length) continue;
        const zonesZone = zones.room[zone];
        zonesZone.check([visited.specifier, found.bytes(), cwd], report);
      }
    }
  }
}

/** A zone as it appears in the options. */
class ZoneOptions implements Value {
  constructor(
    readonly target: Inline<Pinned<Vec<Bytes>>>,
    readonly from: Inline<Pinned<Vec<Bytes>>>,
    readonly except: Inline<Pinned<Vec<Bytes>>>,
    public message: string,
  ) {}

  moved(): ZoneOptions {
    return new ZoneOptions(this.target.moved(), this.from.moved(), this.except.moved(), this.message);
  }

  become(this: Pinned<ZoneOptions>, other: ZoneOptions): void {
    this.target.become(other.target);
    this.from.become(other.from);
    this.except.become(other.except);
    this.message = other.message;
  }
}

const RESTRICTED: Message = Message.new("", 'Unexpected path "{{importPath}}" imported in restricted zone.{{message}}');

const EXCEPTION_IS_NO_DESCENDANT: Message = Message.new(
  "",
  "Restricted path exceptions must be descendants of the configured `from` path for that zone.",
);

const FROM_IS_MIXED: Message = Message.new("", "Restricted path `from` must contain either only glob patterns or none");

const EXCEPTION_IS_NO_GLOB: Message = Message.new(
  "",
  "Restricted path exceptions must be glob patterns when `from` contains glob patterns",
);

const enum TargetKind {
  Glob,
  /** The path itself and everything under it. */
  Path,
}
type Target =
  { readonly kind: TargetKind.Glob; readonly value: Minimatch } | { readonly kind: TargetKind.Path; readonly value: Pinned<Buf> };

/** A zone's validators. */
const enum ValidatorsKind {
  /** `computeMixedGlobAndAbsolutePathValidator` */
  Mixed,
  /**
   * `computeGlobPatternPathValidator` for each glob. They all share the exceptions, which are `null` if one of them
   * isn't a glob.
   */
  Globs,
  /**
   * `computeAbsolutePathValidator`: each path with its exceptions, which are `null` if one of them isn't under the
   * path.
   */
  Paths,
}
type Validators =
  | { readonly kind: ValidatorsKind.Mixed }
  | { readonly kind: ValidatorsKind.Globs; readonly first: Pinned<Vec<Minimatch>>; readonly second: Pinned<Vec<Minimatch>> | null }
  | { readonly kind: ValidatorsKind.Paths; readonly value: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>> | null]>> };

class Zone implements Value {
  constructor(
    readonly target: Pinned<Vec<Target>>,
    readonly from: Validators,
    /** Starts with a space. ESLint interpolates it as part of the message. */
    readonly message: string,
  ) {}

  /** `makePathValidators` */
  static new(zoneOptions: Pinned<ZoneOptions>, basePath: Bytes): Zone {
    const all = zoneOptions.from.all();
    let count = 0;
    for (const item of all) {
      if (!isGlob(item)) continue;
      count++;
    }
    let from: Validators;
    if (count === 0) {
      const bytess = zoneOptions.from.all();
      const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>> | null]>());
      vec.reserve(bytess.length);
      for (const item of bytess) {
        const fromResolve = pinned(resolve(basePath, item));
        const exceptions = mappedList<Bytes, Pinned<Buf>>(zoneOptions.except.all(), item => resolve(fromResolve.bytes(), item));
        // `importType(..) !== 'parent'`
        const areValid = exceptions.all().every(x => !isExternal(relative(fromResolve.bytes(), x.bytes()).bytes()));
        vec.push([fromResolve, areValid ? exceptions : null]);
      }
      from = { kind: ValidatorsKind.Paths, value: vec };
    } else if (count === zoneOptions.from.length) {
      const areValid = zoneOptions.except.all().every(x => isGlob(x));
      const fromMappedList = mappedList<Bytes, Minimatch>(zoneOptions.from.all(), item => newGlob(resolve(basePath, item).bytes()));
      from = {
        kind: ValidatorsKind.Globs,
        first: fromMappedList,
        second: areValid ? mappedList<Bytes, Minimatch>(zoneOptions.except.all(), item => newGlob(item)) : null,
      };
    } else {
      from = { kind: ValidatorsKind.Mixed };
    }
    const bytess = zoneOptions.target.all();
    const target = pinned(new Vec<Target>());
    target.reserve(bytess.length);
    for (const item of bytess) {
      const target2 = pinned(resolve(basePath, item));
      target.push(
        isGlob(target2.bytes()) ? { kind: TargetKind.Glob, value: newGlob(target2.bytes()) } : { kind: TargetKind.Path, value: target2 },
      );
    }
    return new Zone(target, from, zoneOptions.message);
  }

  /**
   * Reports what `checkForRestrictedImportPath` reports for the zone. `found`: the file that `importPath` resolves
   * to.
   */
  check(given: [Bytes, Bytes, Bytes], report: (a: Message) => Pinned<Report>): void {
    const [importPath, path, cwd] = given;
    const x = this.from;
    switch (x.kind) {
      case ValidatorsKind.Mixed:
        report(FROM_IS_MIXED).drop();
        return;
      case ValidatorsKind.Globs: {
        const { first: from, second: exceptions } = x;
        const all = from.all();
        if (exceptions === null) {
          for (const item of all) {
            if (!globMatches(item, path)) continue;
            report(EXCEPTION_IS_NO_GLOB).drop();
          }
          return;
        }
        if (exceptions !== null) {
          if (exceptions.all().some(x => globMatches(x, path))) return;
        }
        for (const item of all) {
          if (!globMatches(item, path)) continue;
          const message = pinned(interpolateText(this.message, name => (name === "importPath" ? importPath : null)));
          report(RESTRICTED).data("message", message).drop();
        }
        return;
      }
      case ValidatorsKind.Paths: {
        const from = x.value;
        // `path.relative`
        const absolute = pinned(resolve(cwd, path));
        const filepath = absolute.bytes();
        for (const item of from.all()) {
          if (!containsPath(filepath, item[0].bytes())) continue;
          if (item[1] !== null) continue;
          report(EXCEPTION_IS_NO_DESCENDANT).drop();
        }
        for (const exceptions of from.all()) {
          if (!containsPath(filepath, exceptions[0].bytes())) continue;
          const exceptions2 = exceptions[1];
          if (exceptions2 === null) continue;
          if (!exceptions2.all().some(x => containsPath(filepath, x.bytes()))) {
            const message = pinned(interpolateText(this.message, name => (name === "importPath" ? importPath : null)));
            report(RESTRICTED).data("message", message).drop();
          }
        }
        return;
      }
    }
  }
}

/** `containsPath`. Both are absolute and resolved. */
function containsPath(filepath: Bytes, target: Bytes): boolean {
  const rest = stripPrefixBytes(filepath, target);
  if (rest !== null && rest.length === 0) return true;
  if (rest !== null && rest.length >= 1 && rest[0] === ch("/")) {
    const rest2 = cut(rest, 1);
    // Only a Windows path or a root can need the full comparison.
    return !startsWithText(rest2, "..");
  }
  if (target.length > 1 && startsWithText(target, "/") && !startsWithText(target, "//")) return false;
  const buffer = pinned(relative(target, filepath));
  return !startsWithText(buffer.bytes(), "..");
}

/** `isMatchingTargetPath` */
function targetHas(self: Target, filename: Bytes): boolean {
  "use inline";
  if (self.kind === TargetKind.Glob) {
    const pattern = self.value;
    return globMatches(pattern, filename);
  }
  const target = self.value;
  return containsPath(filename, target.bytes());
}

/** `[].concat(value)`, keeping only the strings. */
function stringsOf(value: Json | null): Vec<Bytes> {
  if (value !== null && value.kind === JsonKind.Array) {
    const all = value.value.all();
    const vec = pinned(new Vec<Bytes>());
    for (const item of all) {
      const str = jsonAsStr(item);
      if (str === null) continue;
      vec.push(kept(str));
    }
    return vec.moved();
  }
  if (value !== null) {
    const str = jsonAsStr(value);
    const all: Lasting<Bytes[]> = str !== null ? [kept(str)] : [];
    return vecOf<Bytes>(all);
  }
  return new Vec<Bytes>();
}
