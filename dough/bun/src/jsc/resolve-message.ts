"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isAsciiLetter, isText, startsWithText } from "../../rust/bytes.ts";
import { addAsUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { ImportKind, MetadataKind, type Msg, babyStringSlice } from "../ast/index.ts";
import { containsChar, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { CoreString } from "../bun-core/string/index.ts";
import { jsResolveMessageFromJs } from "../codegen/generated-bindgen-bun-jsc.ts";
import { BuildMessage, kindToJs } from "./build-message.ts";
import { stringIntoJs, stringToJs } from "./bun-string-jsc.ts";
import { type JscErrorError, errorName } from "./error.ts";
import type { WrapperGuard } from "./index.ts";
import { jsValueJsEmptyString } from "./jsvalue.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { createAtom } from "../model/core/string.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../model/jsc/js-value.ts";
import { isPackagePath } from "../paths/index.ts";
import { isSep } from "../paths/portable.ts";

export class ResolveMessage {
  constructor(
    readonly msg: Msg,
    readonly referrer: Bytes,
  ) {}

  getCode(): JSValue {
    const metadata = this.msg.metadata;
    if (metadata.kind === MetadataKind.Resolve) {
      const resolve = metadata.value;
      let code: Bytes;
      block: {
        const specifier = babyStringSlice(resolve.specifier, cowDeref_U8s(this.msg.data.text));
        switch (resolve.importKind) {
          case ImportKind.Require:
            // Match Node.js error codes. CommonJS is historic
            // before they started prefixing with 'ERR_'
            if (startsWithText(specifier, "node:")) {
              code = letters("ERR_UNKNOWN_BUILTIN_MODULE");
              break block;
            }
            // require resolve does not have the UNKNOWN_BUILTIN_MODULE error code
            code = letters("MODULE_NOT_FOUND");
            break block;
          case ImportKind.RequireResolve:
            code = letters("MODULE_NOT_FOUND");
            break;
          case ImportKind.Stmt:
          case ImportKind.Dynamic:
            if (startsWithText(specifier, "node:")) {
              code = letters("ERR_UNKNOWN_BUILTIN_MODULE");
              break block;
            }
            code = letters("ERR_MODULE_NOT_FOUND");
            break block;
          default:
            code = letters("RESOLVE_ERROR");
            break;
        }
        break block;
      }
      return stringIntoJs(createAtom(code));
    }
    return JSVALUE_UNDEFINED;
  }

  getColumn(): i32 {
    "use inline";
    const location = this.msg.data.location;
    if (location !== null) return Math.max((location.column - 1) | 0, 0);
    return 0;
  }

  getLine(): i32 {
    "use inline";
    const location = this.msg.data.location;
    if (location !== null) return Math.max((location.line - 1) | 0, 0);
    return 0;
  }

  static fmt(specifier: Bytes, referrer: Bytes, err: JscErrorError, importKind: ImportKind): Buf {
    const out = pinned(new Buf());
    if (importKind !== ImportKind.RequireResolve && startsWithText(specifier, "node:")) {
      out.addText("No such built-in module: ");
      addAsUtf8(out, specifier);
      // This matches Node.js exactly.
      return out.moved();
    }
    // The same logical error can arrive nested (e.g. via
    // `CrateError::Resolver(resolver::Error.ModuleNotFound)`), so dispatch
    // on the tag string rather than structural equality.
    const errName = errorName(err);
    if (errName === "ModuleNotFound") {
      if (isText(referrer, "bun:main")) {
        out.addText("Module not found '");
        addAsUtf8(out, specifier);
        out.push(39);
        return out.moved();
      }
      if (isPackagePath(specifier) && !containsChar(specifier, ch("/"))) {
        out.addText("Cannot find package '");
        addAsUtf8(out, specifier);
        out.addShort(0x27206d6f72662027n, 8);
        addAsUtf8(out, referrer);
        out.push(39);
      } else {
        out.addText("Cannot find module '");
        addAsUtf8(out, specifier);
        out.addShort(0x27206d6f72662027n, 8);
        addAsUtf8(out, referrer);
        out.push(39);
      }
      return out.moved();
    }
    if (errName === "InvalidDataURL") {
      out.addText("Cannot resolve invalid data URL '");
      addAsUtf8(out, specifier);
      out.addShort(0x27206d6f72662027n, 8);
      addAsUtf8(out, referrer);
      out.push(39);
      return out.moved();
    }
    if (errName === "InvalidURL") {
      out.addText("Cannot resolve invalid URL '");
      addAsUtf8(out, specifier);
      out.addShort(0x27206d6f72662027n, 8);
      addAsUtf8(out, referrer);
      out.push(39);
      return out.moved();
    }
    // else
    if (isPackagePath(specifier)) {
      out.addText(errorName(err));
      out.addText(" while resolving package '");
      addAsUtf8(out, specifier);
      out.addShort(0x27206d6f72662027n, 8);
      addAsUtf8(out, referrer);
      out.push(39);
    } else {
      out.addText(errorName(err));
      out.addText(" while resolving '");
      addAsUtf8(out, specifier);
      out.addShort(0x27206d6f72662027n, 8);
      addAsUtf8(out, referrer);
      out.push(39);
    }
    return out.moved();
  }

  getPosition(): JSValue {
    return BuildMessage.generatePositionObject(this.msg);
  }

  /**
   * Module-not-found for a runtime import kind whose `.message` /
   * `.requireStack` should match Node.js. Returns `(import_kind, specifier,
   * usable_referrer)`; `None` keeps the original Bun-formatted text.
   */
  nodeErrorShape(): [ImportKind, Bytes, Bytes | null] | null {
    const metadata = this.msg.metadata;
    if (metadata.kind !== MetadataKind.Resolve) return null;
    const resolve = metadata.value;
    const importKind = resolve.importKind;
    if (!(
      importKind === ImportKind.Require ||
      importKind === ImportKind.RequireResolve ||
      importKind === ImportKind.Stmt ||
      importKind === ImportKind.Dynamic
    ))
      return null;
    // Fallback paths tag every CrateError as `ModuleNotFound`, so gate on
    // the formatted text rather than `resolve.err` to leave InvalidURL /
    // InvalidDataURL / ENAMETOOLONG messages untouched.
    const text = cowDeref_U8s(this.msg.data.text);
    if (!(startsWithText(text, "Cannot find module '") || startsWithText(text, "Cannot find package '"))) return null;
    // `require.resolve('node:missing')` is a plain MODULE_NOT_FOUND in
    // Node; every other kind reports ERR_UNKNOWN_BUILTIN_MODULE instead.
    const specifier = babyStringSlice(resolve.specifier, cowDeref_U8s(this.msg.data.text));
    if (startsWithText(specifier, "node:") && resolve.importKind !== ImportKind.RequireResolve) return null;
    const r = this.referrer;
    const referrer = r.length !== 0 && !isText(r, "bun:main") ? this.referrer : null;
    return [resolve.importKind, specifier, referrer];
  }

  /**
   * Node's message for a module-not-found error, or `null` when the
   * original text should be kept.
   */
  nodeMessage(): Pinned<Buf> | null {
    const nodeErrorShape = this.nodeErrorShape();
    if (nodeErrorShape === null) return null;
    const [kind, specifier, referrer] = nodeErrorShape;
    const out = pinned(new Buf());
    if (kind === ImportKind.Require || kind === ImportKind.RequireResolve) {
      out.addText("Cannot find module '");
      addAsUtf8(out, specifier);
      out.push(39);
      if (referrer !== null) {
        out.addText("\nRequire stack:\n- ");
        addAsUtf8(out, referrer);
      }
    } else if (kind === ImportKind.Stmt || kind === ImportKind.Dynamic) {
      if (referrer === null) return null;
      if (isBareEsmSpecifier(specifier)) {
        out.addText("Cannot find package '");
        addAsUtf8(out, esmPackageName(specifier));
        out.addText("' imported from ");
        addAsUtf8(out, referrer);
      } else {
        out.addText("Cannot find module '");
        addAsUtf8(out, specifier);
        out.addText("' imported from ");
        addAsUtf8(out, referrer);
      }
    } else {
      return null;
    }
    return out;
  }

  getMessage(): Cow<Bytes, Pinned<Buf>> {
    const text = this.nodeMessage();
    if (text !== null) return { kind: CowKind.Owned, value: text };
    return { kind: CowKind.Borrowed, value: cowDeref_U8s(this.msg.data.text) };
  }

  getRequireStack(): Lasting<Bytes[]> | null {
    const nodeErrorShape = this.nodeErrorShape();
    if (nodeErrorShape === null) return null;
    const [kind, , referrer] = nodeErrorShape;
    if (kind === ImportKind.Require || kind === ImportKind.RequireResolve) {
      const all: Lasting<Bytes[]> = referrer !== null ? [referrer] : [];
      return all;
    }
    return null;
  }

  getLevel(): JSValue {
    return kindToJs(this.msg.kind);
  }

  getSpecifier(): Bytes {
    const metadata = this.msg.metadata;
    if (metadata.kind === MetadataKind.Resolve) {
      const resolve = metadata.value;
      return babyStringSlice(resolve.specifier, cowDeref_U8s(this.msg.data.text));
    }
    // Unreachable in practice (ResolveMessage is only constructed for
    // `.resolve` metadata).
    return NOTHING;
  }

  getImportKind(): JSValue {
    return this.importKindToJs();
  }

  importKindToJs(): JSValue {
    const metadata = this.msg.metadata;
    const x =
      metadata.kind === MetadataKind.Resolve
        ? stringToJs(CoreString.static(importKindLabel(metadata.value.importKind)))
        : jsValueJsEmptyString();
    return x;
  }

  static fromJs(value: JSValue): WrapperGuard<ResolveMessage> | null {
    return jsResolveMessageFromJs(value);
  }
}

/**
 * `ImportKind.label()` — the canonical table lives in
 * `ImportKind.label`, but
 * `MetadataResolve.importKind` is the type-only `ImportKind`.
 * Replicate the table here verbatim.
 */
function importKindLabel(kind: ImportKind): Bytes {
  switch (kind) {
    case ImportKind.EntryPointRun:
      return letters("entry-point-run");
    case ImportKind.EntryPointBuild:
      return letters("entry-point-build");
    case ImportKind.Stmt:
      return letters("import-statement");
    case ImportKind.Require:
      return letters("require-call");
    case ImportKind.Dynamic:
      return letters("dynamic-import");
    case ImportKind.RequireResolve:
      return letters("require-resolve");
    case ImportKind.At:
      return letters("import-rule");
    case ImportKind.AtConditional:
      return NOTHING;
    case ImportKind.Url:
      return letters("url-token");
    case ImportKind.Composes:
      return letters("composes");
    case ImportKind.Internal:
      return letters("internal");
    default:
      return letters("html_manifest");
  }
}

/**
 * Host-agnostic bare-specifier check for Node ESM error shaping. Must not vary by host:
 * relative, separator-led, and ASCII-letter drive forms are path-like; everything else is a
 * package. Unlike `isAbsolute`, the drive byte must be alphabetic.
 */
function isBareEsmSpecifier(s: Bytes): boolean {
  if (s.length === 0 || (s.length === 1 && s[0] === ch(".")) || isText(s, "..")) return false;
  if (s.length >= 1) {
    const b = s[0];
    if (isSep(b)) return false;
  }
  if (s.length >= 2 && s[0] === ch(".")) {
    const b = s[1];
    if (isSep(b)) return false;
  }
  if (s.length >= 3 && s[0] === ch(".") && s[1] === ch(".")) {
    const b = s[2];
    if (isSep(b)) return false;
  }
  if (s.length >= 3 && s[1] === ch(":")) {
    const d = s[0];
    const b = s[2];
    if (isAsciiLetter(d) && isSep(b)) return false;
  }
  return true;
}

/**
 * First path segment of a bare specifier ("@scope/name" keeps two),
 * matching Node's ERR_MODULE_NOT_FOUND "Cannot find package '<name>'".
 */
function esmPackageName(specifier: Bytes): Bytes {
  const slashAfter = (from: usize): usize => {
    const index = indexOfCharUsize(specifier.subarray(from), ch("/"));
    return index !== null ? from + index : specifier.length;
  };
  let end: usize = slashAfter(0);
  if (startsWithText(specifier, "@") && end < specifier.length) end = slashAfter(end + 1);
  return specifier.subarray(0, end);
}
