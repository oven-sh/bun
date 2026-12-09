"use on demand";
"use among threads";
import { Buf, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText } from "../../../rust/bytes.ts";
import { orNull } from "../../../rust/core.ts";
import { defined } from "../../../rust/pointers.ts";
import { Vec, pinned, vecCopied, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { lastIndexOf } from "../../bun-core/string/immutable.ts";
import { Parser } from "../language.ts";
import { extname, portable } from "../paths.ts";
import { Regex } from "../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../regex/validator.ts";
import { type Json, jsonAsArray, jsonAsObject, jsonAsStr, jsonGet, jsonIsTruthy } from "../../sema/json.ts";

/** The JavaScript extensions used if `import/extensions` isn't set. */
const EXTENSIONS: [Bytes, Bytes, Bytes] = [letters(".js"), letters(".mjs"), letters(".cjs")];

const MAKE_VALID_EXTENSION_SET_TABLE: Lasting<Bytes[]> = [EXTENSIONS[0], EXTENSIONS[1], EXTENSIONS[2]];

/** A file's settings. */
export class Settings implements Value {
  constructor(
    readonly settings: Json,
    /** `cachedSet` */
    public extensions: Pinned<Vec<Bytes>> | null,
    /** `import/ignore` */
    public ignore: Pinned<Vec<Pinned<Regex>>> | null,
    /** `import/internal-regex` */
    public internalRegex: Pinned<Regex> | null | undefined,
  ) {}

  moved(): Settings {
    return new Settings(this.settings, this.extensions, this.ignore, this.internalRegex);
  }

  static new(settings: Json): Settings {
    return new Settings(settings, /* extensions */ null, /* ignore */ null, /* internalRegex */ undefined);
  }

  makeValidExtensionSet(this: Pinned<Settings>): Vec<Bytes> {
    const own = truthy(jsonGet(this.settings, letters("import/extensions")));
    const exts = own !== null ? pinned(new Vec<Bytes>(128)) : pinned(vecCopied<Bytes>(MAKE_VALID_EXTENSION_SET_TABLE, 128));
    const parsers = jsonGet(this.settings, letters("import/parsers"));
    const bufs = parsers !== null ? jsonAsObject(parsers) : null;
    const parsers2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    const jsons = own !== null ? jsonAsArray(own) : null;
    const items: Lasting<Json[]> = jsons !== null ? jsons : [];
    for (const ext of items) {
      const ext2 = jsonAsStr(ext);
      if (ext2 === null) continue;
      if (!exts.all().some(other => isSame(other, ext2))) exts.push(ext2);
    }
    for (const part of parsers2) {
      const array = jsonAsArray(part[1]);
      const items: Lasting<Json[]> = array !== null ? array : [];
      for (const ext of items) {
        const ext2 = jsonAsStr(ext);
        if (ext2 === null) continue;
        if (!exts.all().some(other => isSame(other, ext2))) exts.push(ext2);
      }
    }
    return exts.moved();
  }

  validExtensions(this: Pinned<Settings>): Lasting<Bytes[]> {
    "use inline";
    this.extensions ??= this.makeValidExtensionSet();
    return this.extensions.all();
  }

  /** `getFileExtensions`: in the order written, without duplicates. */
  fileExtensions(this: Pinned<Settings>): Vec<Bytes> {
    "use inline";
    return vecCopied<Bytes>(this.validExtensions(), 128);
  }

  hasValidExtension(this: Pinned<Settings>, path: Bytes): boolean {
    const pathExtname = extname(path);
    return this.validExtensions().some(other => isSame(other, pathExtname));
  }

  /** `ignore` */
  isIgnored(this: Pinned<Settings>, path: Bytes): boolean {
    if (!this.hasValidExtension(path)) return true;
    if (this.ignore === null) {
      const json = jsonGet(this.settings, letters("import/ignore"));
      const jsons = json !== null ? jsonAsArray(json) : null;
      const items: Lasting<Json[]> = jsons !== null ? jsons : [];
      const ignore = pinned(new Vec<Pinned<Regex>>());
      for (const item of items) {
        const str = jsonAsStr(item);
        if (str === null) continue;
        const result: Pinned<Regex> | null = orNull(() => Regex.fromBytes(str, NOTHING), ThrownValidatorSyntaxError);
        if (result === null) continue;
        ignore.push(result);
      }
      this.ignore = ignore;
    }
    const ignore = this.ignore;
    return ignore.all().some(x => x.test(path));
  }

  /** `extras.indexOf(name) > -1` in `isBuiltIn` */
  isCoreModule(this: Pinned<Settings>, name: Bytes): boolean {
    const json = jsonGet(this.settings, letters("import/core-modules"));
    const jsons = json !== null ? jsonAsArray(json) : null;
    const items: Lasting<Json[]> = jsons !== null ? jsons : [];
    const found = items.some(item => {
      const str = jsonAsStr(item);
      if (str === null) return false;
      return isSame(str, name);
    });
    return found;
  }

  isInternalRegexMatch(this: Pinned<Settings>, name: Bytes): boolean {
    if (this.internalRegex === undefined) {
      const f = (): Pinned<Regex> | null => {
        const internalScope = truthy(jsonGet(this.settings, letters("import/internal-regex")));
        if (internalScope === null) return null;
        try {
          const str = jsonAsStr(internalScope);
          if (str === null) return null;
          return Regex.fromBytes(str, NOTHING);
        } catch (e) {
          if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
          return null;
        }
      };
      this.internalRegex = f();
    }
    const regex = defined(this.internalRegex);
    return regex !== null && regex.test(name);
  }

  /** `folders` in `isExternalPath` */
  externalModuleFolders(this: Pinned<Settings>): Vec<Bytes> {
    const folders = truthy(jsonGet(this.settings, letters("import/external-module-folders")));
    if (folders !== null) {
      const array = jsonAsArray(folders);
      const items: Lasting<Json[]> = array !== null ? array : [];
      const all = pinned(new Vec<Bytes>(64));
      for (const item of items) {
        const str = jsonAsStr(item);
        if (str === null) continue;
        all.push(str);
      }
      return all.moved();
    }
    return vecOf<Bytes>([letters("node_modules")]);
  }

  /** The keys of `docStyleParsers`, in order. */
  docstyle(this: Pinned<Settings>): Vec<DocStyle> {
    const docstyle = truthy(jsonGet(this.settings, letters("import/docstyle")));
    if (docstyle === null) return vecOf<DocStyle>([DocStyle.Jsdoc]);
    const styles = pinned(new Vec<DocStyle>(64));
    // Upstream throws when it reaches an unknown style, so the styles after it are never used.
    const array = jsonAsArray(docstyle);
    const all: Lasting<Json[]> = array !== null ? array : [];
    for (const style of all) {
      const f = (it: Json): DocStyle | null => {
        const name = jsonAsStr(it);
        if (name === null) return null;
        return docStyleNamed(name);
      };
      const style2 = f(style);
      if (style2 === null) break;
      if (!styles.all().includes(style2)) styles.push(style2);
    }
    return styles.moved();
  }

  /** `getParserPath`. `null` means the linted file's own parser. */
  parserFor(this: Pinned<Settings>, path: Bytes): Parser | null {
    const json = jsonGet(this.settings, letters("import/parsers"));
    if (json === null) return null;
    const parsers = jsonAsObject(json);
    if (parsers === null) return null;
    const extension = extname(path);
    let found: [Pinned<Buf>, Json] | null = null;
    for (const parser of parsers) {
      const extensions = parser[1];
      const array = jsonAsArray(extensions);
      const items: Lasting<Json[]> = array !== null ? array : [];
      const itemsFound = items.some(item => {
        const str = jsonAsStr(item);
        if (str === null) return false;
        return isSame(str, extension);
      });
      if (itemsFound) {
        found = parser;
        break;
      }
    }
    if (found === null) return null;
    const parserPath = found[0];
    return parserNamed(parserPath.bytes());
  }

  /** `import/node-version`, whatever its type. */
  nodeVersion(this: Pinned<Settings>): Json | null {
    return jsonGet(this.settings, letters("import/node-version"));
  }
}

/** A key of `availableDocStyleParsers`. */
export const enum DocStyle {
  Jsdoc,
  Tomdoc,
}

function docStyleNamed(name: Bytes): DocStyle | null {
  "use inline";
  if (isText(name, "jsdoc")) return DocStyle.Jsdoc;
  if (isText(name, "tomdoc")) return DocStyle.Tomdoc;
  return null;
}

/** `value || ..`: `null` for a falsy value. */
function truthy(value: Json | null): Json | null {
  "use inline";
  return value !== null && jsonIsTruthy(value) ? value : null;
}

/**
 * True if `require(name)` loads `package`. `name` is either the package name or a `require.resolve` result, which is a
 * file inside the package.
 */
export function isPackageOrFileInIt(name: Bytes, package_: Bytes): boolean {
  const path = pinned(portable(name, name));
  const at = lastIndexOf(path.bytes(), letters("/node_modules/"));
  let inside: Bytes;
  if (at !== null) {
    const from = at + 14;
    inside = from <= path.length ? cut(path.room, from, path.length) : NOTHING;
  } else {
    inside = path.bytes();
  }
  const rest = stripPrefixBytes(inside, package_);
  if (rest !== null && (rest.length === 0 || (rest.length >= 1 && rest[0] === ch("/")))) return true;
  return false;
}

function parserNamed(name: Bytes): Parser {
  "use inline";
  if (isPackageOrFileInIt(name, letters("espree"))) return Parser.Espree;
  if (isPackageOrFileInIt(name, letters("@typescript-eslint/parser"))) return Parser.TypeScript;
  return Parser.Other;
}
