"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { orNull } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { withoutUtf8Bom } from "../../bun-core/string/immutable.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { parse } from "../linter/json-v8.ts";
import type { Modules } from "../modules.ts";
import { dirname, join, resolve } from "../paths.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type Json, jsonAsStr, jsonGet, jsonIsTruthy } from "../../sema/json.ts";

/** `findUp(filename, cwd)`: looks in `cwd` itself, then in each directory above it. */
function findUp(modules: Modules, filename: Bytes, cwd: Bytes): Pinned<Buf> | null {
  const dir = pinned(resolve(modules.cwd(), cwd));
  let next: Bytes | null = dir.bytes();
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let found: Pinned<Buf> | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    const join2 = pinned(join(item, filename));
    if (modules.exists(join2.bytes())) {
      found = join2;
      break;
    }
  }
  return found;
}

/** `pkgUp({ cwd: from })`. The rules pass a file path as `from`, and the search treats it like a directory. */
export function pkgUp(modules: Modules, from: Bytes): Pinned<Buf> | null {
  return findUp(modules, letters("package.json"), from);
}

/**
 * `readPkgUp({ cwd: from })`. Returns `pkg` and `path`. `null` is upstream's `{}`, which means there's no
 * `package.json` or the closest one isn't valid JSON.
 */
export function readPkgUp(modules: Modules, from: Bytes): [Json, Pinned<Buf>] | null {
  const fp = pkgUp(modules, from);
  if (fp === null) return null;
  const content = modules.read(fp.bytes());
  if (content === null) return null;
  const pkg: Json | null = orNull(() => parse(withoutUtf8Bom(cowDeref_U8s(content))), ThrownVecU8);
  if (pkg === null) return null;
  return [pkg, fp];
}

/**
 * `getFilePackagePath(filePath)`, and `getContextPackagePath(context)` when called with the linted file's path. `null`
 * where upstream throws.
 */
export function filePackagePath(modules: Modules, filePath: Bytes): Pinned<Buf> | null {
  const fp = pkgUp(modules, filePath);
  if (fp === null) return null;
  return Buf.of(dirname(fp.bytes()));
}

/** The result of `findNamedPackage` in `no-relative-packages`, if its `pkg` is truthy. */
export class NamedPackage implements Value {
  constructor(
    /** `pkg.name`. `null` if it isn't a string. */
    readonly name: Pinned<Buf> | null,
    /** The path of its `package.json`. */
    readonly path: Pinned<Buf>,
  ) {}
}

/**
 * Also returns `null` where upstream loops forever, which is when the `package.json` in the root directory has no
 * name.
 */
export function findNamedPackage(modules: Modules, filePath: Bytes): NamedPackage | null {
  let from: Pinned<Buf> = Buf.of(filePath);
  for (;;) {
    const pkgUp = readPkgUp(modules, from.bytes());
    if (pkgUp === null) return null;
    const [pkg, path] = pkgUp;
    if (!jsonIsTruthy(pkg)) return null;
    const name = jsonGet(pkg, letters("name"));
    if (name !== null && jsonIsTruthy(name)) {
      const str = jsonAsStr(name);
      return new NamedPackage(str !== null ? Buf.of(str) : null, path);
    }
    const directory = dirname(path.bytes());
    const above = dirname(directory);
    if (above.length === directory.length) return null;
    from = Buf.of(above);
  }
}

/** `getFilePackageName(filePath)`. `null` for `null`, or for a name that isn't a string. */
export function filePackageName(modules: Modules, filePath: Bytes): Pinned<Buf> | null {
  "use inline";
  const namedPackage = findNamedPackage(modules, filePath);
  if (namedPackage === null) return null;
  return namedPackage.name;
}
