"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { isUppercaseChar } from "../../../../rust/texts.ts";
import { wtf8FirstCodepoint } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { Func } from "../../ast/decl.ts";
import { body } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getDeclarationOfVariable } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationTag } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const USE_CLIENT_BIT: u32 = bitOfName("use client");

/** Prevent client components from being async functions. */
export class NoAsyncClientComponent implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-async-client-component", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoAsyncClientComponent {
    return new NoAsyncClientComponent();
  }

  start(file: File): true | null {
    let bit = mentionsBit(file, USE_CLIENT_BIT);
    if (bit) {
      let found: boolean = false;
      for (const stmt of body(file).each(Stmt)) {
        const directive = stmt.directive();
        if (directive === null) break;
        if (isText(directive, "use client")) {
          found = true;
          break;
        }
      }
      bit = found;
    }
    return bit ? true : null;
  }

  finish(cx: Pinned<Cx<NoAsyncClientComponent>>): void {
    for (const stmt of body(cx.base.file).each(Stmt)) nextjsNoAsyncClientComponentCheck(stmt, cx);
  }
}

const NO_ASYNC_CLIENT_COMPONENT: Message = Message.new("", "Prevent client components from being async functions.");

function startsWithUppercase(name: Bytes): boolean {
  "use inline";
  const wtf8FirstCodepoint2 = wtf8FirstCodepoint(name);
  const x = wtf8FirstCodepoint2 !== null ? fromU32(wtf8FirstCodepoint2) : null;
  return x !== null && isUppercaseChar(x);
}

/** Returns the name of an `async function Name`. */
function nameOfAsyncComponent(func: Func): Ident | null {
  const name = func.getName();
  return name !== null && func.isAsync() && startsWithUppercase(name.bytes()) ? name : null;
}

function nextjsNoAsyncClientComponentCheck(stmt: Stmt, cx: Pinned<Cx<NoAsyncClientComponent>>): void {
  const kind = stmt.kind();
  if (kind.kind === StmtKindTag.Fn) {
    const func = kind.value;
    if (stmt.isDefaultExport()) {
      const name = nameOfAsyncComponent(func);
      if (name !== null) {
        cx.report(name, NO_ASYNC_CLIENT_COMPONENT).drop();
        return;
      }
      return;
    }
  }
  if (kind.kind === StmtKindTag.ExportDefault) {
    const id = kind.value;
    if (!id.isParenthesized()) {
      const declarationOfVariable = getDeclarationOfVariable(id);
      if (declarationOfVariable !== null && declarationOfVariable.kind === DeclarationTag.Fn) {
        const func = declarationOfVariable.value;
        const name = nameOfAsyncComponent(func);
        if (name !== null) {
          cx.report(name, NO_ASYNC_CLIENT_COMPONENT).drop();
          return;
        }
        return;
      }
      if (declarationOfVariable !== null && declarationOfVariable.kind === DeclarationTag.Var) {
        const binding = declarationOfVariable.value;
        const parent = binding.parent();
        if (parent.kind === NodeKind.VarDecl) {
          const declarator = parent.value;
          const ident = binding.asIdent();
          if (ident !== null && startsWithUppercase(ident.bytes())) {
            const init = declarator.init();
            if (init !== null && !init.isParenthesized()) {
              const func = init.asFn();
              if (func !== null && func.isArrow() && func.isAsync()) cx.report(binding, NO_ASYNC_CLIENT_COMPONENT).drop();
            }
          }
        }
      }
    }
  }
}
