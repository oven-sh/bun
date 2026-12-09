"use on demand";
"use among threads";
import { utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { ch } from "dough";
import { type Func, Param } from "../../ast/decl.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { optionsStr } from "../../options.ts";
import { rustRegex } from "../../oxlint/regex-flags.ts";
import type { Regex } from "../../regex/index.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule expects that when you're using the callback pattern in Node.js you'll handle the error. */
export class HandleCallbackErr implements Value {
  constructor(readonly value: ErrorPattern) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "handle-callback-err", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(options: Lasting<Json[]>): HandleCallbackErr {
    const pattern = optionsStr(options, 0) ?? "err";
    const patternRegex = pattern.startsWith(utf8Of(ch("^"))) ? rustRegex(pattern, false) : undefined;
    const regex = patternRegex !== undefined ? patternRegex : null;
    return new HandleCallbackErr(
      regex !== null ? { kind: ErrorPatternKind.Regex, value: regex } : { kind: ErrorPatternKind.Plain, value: pattern },
    );
  }

  start(file: File): true | null {
    const x = this.value;
    if (x.kind === ErrorPatternKind.Plain && !mentionsBit(file, bitOfName(x.value))) return null;
    return true;
  }

  onFunc(func: Func, cx: Pinned<Cx<HandleCallbackErr>>): void {
    switch (func.kind()) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Arrow:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor: {
        const params = func.params().first(Param);
        const ident = params !== null && !params.isRest() ? params.pat() : null;
        if (ident !== null) {
          const name = ident.asIdent();
          if (name !== null && this.matches(name.bytes())) {
            const owner = func.owner();
            if (!(owner.kind === NodeKind.Member && owner.value.isSignature())) {
              const it = ident.symbol();
              if (it !== null) {
                const all = referenceList(it.file).ofVariable(it.index);
                const list = referenceList(it.file).all.all();
                if (all.every(x => new Reference(it.file, list[x]).isInit())) {
                  cx.report(ident, HANDLE_CALLBACK_ERR).drop();
                  return;
                }
              }
            }
          }
        }
        break;
      }
    }
  }

  matches(name: Bytes): boolean {
    const x = this.value;
    if (x.kind === ErrorPatternKind.Plain) {
      const plain = x.value;
      return isText(name, plain);
    }
    return x.value.test(name);
  }
}

const enum ErrorPatternKind {
  Plain,
  Regex,
}
type ErrorPattern =
  | { readonly kind: ErrorPatternKind.Plain; readonly value: string }
  | { readonly kind: ErrorPatternKind.Regex; readonly value: Pinned<Regex> };

const HANDLE_CALLBACK_ERR: Message = Message.new("", "Expected error to be handled.");
