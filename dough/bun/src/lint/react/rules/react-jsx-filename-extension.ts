"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWith, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { body, programSpan, span } from "../../ast/index.ts";
import { Stmt } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { usesTypescriptParser } from "../../linter/globals/index.ts";
import { objectBoolOr, objectGet, objectStr, optionsObject } from "../../options.ts";
import { fileExtension } from "../../oxlint/text.ts";
import { basename, extname } from "../../paths.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

/** Disallow file extensions that may contain JSX */
export class JsxFilenameExtension implements Value {
  constructor(
    /** True for `"as-needed"`, false for `"always"`. */
    readonly allowAsNeeded: boolean,
    /** As written in the options. */
    readonly extensions: Pinned<Vec<Bytes>>,
    readonly ignoreFilesWithoutCode: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-filename-extension", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): JsxFilenameExtension {
    const options2 = optionsObject(options, 0);
    const allowAsNeeded = objectStr(options2, "allow") === "as-needed";
    const json = objectGet(options2, "extensions");
    const extensions = json !== null ? jsonAsArray(json) : null;
    let bytess: Pinned<Vec<Bytes>>;
    if (extensions !== null) {
      const all = pinned(new Vec<Bytes>());
      for (const extension of extensions) {
        const extensionStr = jsonAsStr(extension);
        if (extensionStr === null) continue;
        all.push(kept(extensionStr));
      }
      bytess = all;
    } else {
      bytess = vecOf([letters(".jsx")]);
    }
    return new JsxFilenameExtension(allowAsNeeded, bytess, objectBoolOr(options2, "ignoreFilesWithoutCode", false));
  }

  start(file: File): boolean | null {
    const path = file.path;
    let hasExtAllowed: boolean;
    if (file.language.isOxlint) {
      // oxlint compares the part after the last dot, and accepts an extension with or without its dot.
      const ext = fileExtension(path) ?? NOTHING;
      hasExtAllowed = this.extensions.all().some(x => isSame(withoutDot(x), ext));
    } else {
      if (isText(basename(path), "<text>")) return null;
      hasExtAllowed = this.extensions.all().some(x => x.length !== 0 && endsWith(path, x));
    }
    const hasJsx = file.hasExprs([ExprTag.Jsx]);
    if (!hasExtAllowed && hasJsx) return true;
    if (hasExtAllowed && !hasJsx && this.allowAsNeeded && !(this.ignoreFilesWithoutCode && body(file).isEmpty(Stmt))) return false;
    // ESLint drops the directories in front of `<text>`.
    return null;
  }

  finish(cx: Pinned<Cx<JsxFilenameExtension, boolean>>): void {
    const file = cx.base.file;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint's extension has no dot.
    const ext = isOxlint ? (fileExtension(file.path) ?? NOTHING) : extname(file.path);
    if (cx.state) {
      const all = file.exprsOf(ExprTag.Jsx);
      let best: Expr | null = null;
      let top: u32 | null = null;
      for (const item of all) {
        const expr = groupedExpr(file, item);
        const key = expr.spannedSpan().start;
        if (top === null || orderOf(key, top) < 0) {
          best = expr;
          top = key;
        }
      }
      if (best === null) return;
      if (!isOxlint) {
        cx.report(best, NO_JSX_WITH_EXTENSION).data("ext", ext).atTheEnd().drop();
        return;
      }
      const gone = pinned(
        cx
          .report(best, OXLINT_NO_JSX_WITH_EXTENSION)
          .data("ext", ext)
          .helpWith(() => {
            // oxlint removes duplicates, keeping the first.
            const allowedExtensions = pinned(new Vec<Bytes>());
            for (const extension of this.extensions.all()) {
              const it = withoutDot(extension);
              if (!allowedExtensions.all().some(other => isSame(other, it))) allowedExtensions.push(it);
            }
            const allowedExtensions2 = pinned(new Buf());
            let isFirst = true;
            for (const allowedExtension of allowedExtensions.all()) {
              if (!isFirst) allowedExtensions2.addShort(0x2e202cn, 3);
              isFirst = false;
              allowedExtensions2.add(allowedExtension);
            }
            const allowedExtensions3 = allowedExtensions2.bytes();
            return `Rename the file to use an allowed extension: .${asUtf8(allowedExtensions3)}`;
          }),
      );
      gone.drop();
      return;
    }
    if (isOxlint) {
      // oxlint reports the start of the file.
      cx.report(Span.new(0, 0), OXLINT_EXTENSION_ONLY_FOR_JSX).data("ext", ext).drop();
      return;
    }
    // espree's `Program` spans the whole text.
    const node = usesTypescriptParser(file) ? programSpan(file) : span(file);
    cx.report(node, EXTENSION_ONLY_FOR_JSX).data("ext", ext).atTheEnd().drop();
  }
}

const NO_JSX_WITH_EXTENSION: Message = Message.new("noJSXWithExtension", "JSX not allowed in files with extension '{{ext}}'");
const EXTENSION_ONLY_FOR_JSX: Message = Message.new("extensionOnlyForJSX", "Only files containing JSX may use the extension '{{ext}}'");
const OXLINT_NO_JSX_WITH_EXTENSION: Message = Message.new("", "JSX not allowed in files with extension '.{{ext}}'");
const OXLINT_EXTENSION_ONLY_FOR_JSX: Message = Message.new("", "Only files containing JSX may use the extension '.{{ext}}'");

function withoutDot(extension: Bytes): Bytes {
  return stripPrefix(extension, ".") ?? extension;
}
