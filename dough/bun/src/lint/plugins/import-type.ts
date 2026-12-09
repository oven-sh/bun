"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, cut, isText, startsWithText } from "../../../rust/bytes.ts";
import { defined } from "../../../rust/pointers.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOfCharUsize, isRegexpWordByte } from "../../bun-core/string/immutable.ts";
import { wtf8LenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { settings } from "../ast/index.ts";
import { modules as modulesModules } from "../modules.ts";
import { isAbsolute, relative, resolve } from "../paths.ts";
import { filePackagePath } from "./import-package-path.ts";
import { type Resolved, Resolvers, resolvedFile } from "./import-resolve.ts";
import { Settings } from "./import-settings.ts";
import type { File } from "../runner.ts";
import { isBuiltinModule } from "../utils/node.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** In the order of `types` in `import/order`. Only that rule uses `Object` and `Type`. */
export const enum ImportType {
  Builtin,
  External,
  Internal,
  Unknown,
  Parent,
  Sibling,
  Index,
  Object,
  Type,
  Absolute,
}

export function importTypeNamed(name: Bytes): ImportType | null {
  if (isText(name, "builtin")) return ImportType.Builtin;
  if (isText(name, "external")) return ImportType.External;
  if (isText(name, "internal")) return ImportType.Internal;
  if (isText(name, "unknown")) return ImportType.Unknown;
  if (isText(name, "parent")) return ImportType.Parent;
  if (isText(name, "sibling")) return ImportType.Sibling;
  if (isText(name, "index")) return ImportType.Index;
  if (isText(name, "object")) return ImportType.Object;
  if (isText(name, "type")) return ImportType.Type;
  if (isText(name, "absolute")) return ImportType.Absolute;
  return null;
}

/** `isScoped`: `/^@[^/]+\/?[^/]+/.test(name)`, which counts UTF-16 code units. */
export function isScoped(name: Bytes): boolean {
  const rest = stripPrefix(name, "@");
  if (rest === null) return false;
  const scope = indexOfCharUsize(rest, ch("/")) ?? rest.length;
  const wtf8LenUtf162 = wtf8LenUtf16(cut(rest, 0, scope));
  if (wtf8LenUtf162 === 0) return false;
  if (wtf8LenUtf162 === 1) {
    const at = scope + 1;
    return at < rest.length && rest[at] !== ch("/");
  }
  return true;
}

function baseModule(name: Bytes): Cow<Bytes, Pinned<Buf>> {
  const slash = indexOfCharUsize(name, ch("/"));
  if (isScoped(name)) {
    if (slash === null) {
      // `pkg` is `undefined`.
      return { kind: CowKind.Owned, value: pinned(concat(name, letters("/undefined"))) };
    }
    const rest = cut(name, slash + 1);
    const pkg = indexOfCharUsize(rest, ch("/")) ?? rest.length;
    return { kind: CowKind.Borrowed, value: cut(name, 0, slash + 1 + pkg) };
  }
  return { kind: CowKind.Borrowed, value: cut(name, 0, slash ?? name.length) };
}

/** `isModule`: `/^\w/.test(name)` */
function isModule(name: Bytes): boolean {
  return name.length > 0 && isRegexpWordByte(name[0]);
}

function isRelativeToParent(name: Bytes): boolean {
  "use inline";
  if (
    isText(name, "..") ||
    (name.length >= 3 && name[0] === ch(".") && name[1] === ch(".") && (name[2] === ch("\\") || name[2] === ch("/")))
  )
    return true;
  return false;
}

function isIndex(name: Bytes): boolean {
  "use inline";
  if ((name.length === 1 && name[0] === ch(".")) || isText(name, "./") || isText(name, "./index") || isText(name, "./index.js"))
    return true;
  return false;
}

function isRelativeToSibling(name: Bytes): boolean {
  "use inline";
  if (name.length >= 2 && name[0] === ch(".") && (name[1] === ch("\\") || name[1] === ch("/"))) return true;
  return false;
}

function isExternalLookingName(name: Bytes): boolean {
  "use inline";
  return isModule(name) || isScoped(name);
}

/** State shared by all the specifiers in a file. */
export class ImportTypes implements Value {
  constructor(
    readonly file: File,
    readonly resolvers: Inline<Pinned<Resolvers>>,
    readonly settings: Inline<Pinned<Settings>>,
    /** `getContextPackagePath(context)` */
    public packagePath: Pinned<Buf> | null | undefined,
  ) {}

  /** `null` in the same cases as `Resolvers.of`. */
  static of(file: File): Pinned<ImportTypes> | null {
    const settings2 = Resolvers.of(settings(file));
    if (settings2 === null) return null;
    return new ImportTypes(file, /* resolvers */ settings2.moved(), Settings.new(settings(file)), /* packagePath */ undefined);
  }

  /** `isBuiltIn(name, settings, path)`. Pass `null` where upstream calls it without a path. */
  isBuiltIn(this: Pinned<ImportTypes>, name: Bytes, path: Resolved | null): boolean {
    if ((path !== null && resolvedFile(path) !== null) || name.length === 0) return false;
    const base = baseModule(name);
    return isBuiltinModule(cowDeref_U8s(base)) || this.settings.isCoreModule(cowDeref_U8s(base));
  }

  /** The directory of the closest `package.json`. `null` if there's none, where upstream throws. */
  getPackagePath(this: Pinned<ImportTypes>): Bytes | null {
    if (this.packagePath === undefined) {
      const f = (): Pinned<Buf> | null => {
        const modules2 = modulesModules(this.file);
        if (modules2 === null) return null;
        return filePackagePath(modules2, this.file.path);
      };
      this.packagePath = f();
    }
    const found = defined(this.packagePath);
    return found !== null ? found.bytes() : null;
  }

  /** `path.resolve(path)`, which is the first thing `path.relative` does. */
  absolute(this: Pinned<ImportTypes>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    const modules = modulesModules(this.file);
    if (modules !== null && !isAbsolute(path)) return { kind: CowKind.Owned, value: pinned(resolve(modules.cwd(), path)) };
    return { kind: CowKind.Borrowed, value: path };
  }

  isExternalPath(this: Pinned<ImportTypes>, path: Bytes | null): boolean {
    if (path === null) return false;
    const packagePath = this.getPackagePath();
    if (packagePath === null) return false;
    const buffer = pinned(relative(packagePath, path));
    if (startsWithText(buffer.bytes(), "..")) return true;
    const folders = pinned(this.settings.externalModuleFolders());
    return folders.all().some(x => {
      const folderPath = pinned(resolve(packagePath, x));
      const relativePath = pinned(relative(folderPath.bytes(), path));
      return !startsWithText(relativePath.bytes(), "..");
    });
  }

  isInternalPath(this: Pinned<ImportTypes>, path: Bytes | null): boolean {
    if (path === null) return false;
    const packagePath = this.getPackagePath();
    if (packagePath === null) return true;
    const buffer = pinned(relative(packagePath, path));
    return !startsWithText(buffer.bytes(), "../");
  }

  /** `typeTest`. `path` is only called where the result depends on it, because resolving is the most expensive step. */
  typeTest(this: Pinned<ImportTypes>, name: Bytes, path: () => Resolved): ImportType {
    if (this.settings.isInternalRegexMatch(name)) return ImportType.Internal;
    if (isAbsolute(name)) return ImportType.Absolute;
    if (this.isBuiltIn(name, null) && resolvedFile(path()) === null) return ImportType.Builtin;
    if (isRelativeToParent(name)) return ImportType.Parent;
    if (isIndex(name)) return ImportType.Index;
    if (isRelativeToSibling(name)) return ImportType.Sibling;
    const file2 = resolvedFile(path());
    const path2 = file2 !== null ? this.absolute(file2) : null;
    if (this.isExternalPath(path2 !== null ? cowDeref_U8s(path2) : null)) return ImportType.External;
    if (this.isInternalPath(path2 !== null ? cowDeref_U8s(path2) : null)) return ImportType.Internal;
    if (isExternalLookingName(name)) return ImportType.External;
    return ImportType.Unknown;
  }

  /** `typeTest(name, context, path)` */
  ofResolved(this: Pinned<ImportTypes>, name: Bytes, path: Resolved): ImportType {
    "use inline";
    return this.typeTest(name, () => path);
  }

  isExternalModule(this: Pinned<ImportTypes>, name: Bytes, path: Resolved): boolean {
    "use inline";
    return (isModule(name) || isScoped(name)) && this.ofResolved(name, path) === ImportType.External;
  }

  /** `importType(name, context)` */
  ofName(this: Pinned<ImportTypes>, name: Bytes, isRequire: boolean): ImportType {
    let path: Resolved | null = null as Resolved | null;
    return this.typeTest(name, () => {
      if (path === null) {
        path = null;
        path = this.resolvers.resolve(this.file, name, isRequire);
      }
      return path!;
    });
  }
}
