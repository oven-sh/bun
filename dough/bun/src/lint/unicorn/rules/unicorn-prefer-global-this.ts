"use on demand";
"use among threads";
import { bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { findName } from "../../source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const ALIASES: [string, string, string] = ["window", "self", "global"];
const START_TABLE_6: Lasting<string[]> = [ALIASES[0], ALIASES[1], ALIASES[2]];

/** Prefer `globalThis` over environment-specific global aliases like `window`, `self`, and `global`. */
export class PreferGlobalThis implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-global-this", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): PreferGlobalThis {
    return new PreferGlobalThis();
  }

  start(file: File): true | null {
    "use inline";
    return START_TABLE_6.some(x => findName(file, x) !== null) || null;
  }

  finish(cx: Pinned<Cx<PreferGlobalThis>>): void {
    const file = cx.base.file;
    const all: Lasting<string[]> = [ALIASES[0], ALIASES[1], ALIASES[2]];
    for (const alias of all) {
      if (findName(file, alias) === null) continue;
      const unresolvedNamed = referenceList(file).unresolvedNamed(file.atoms.intern(bytesNear(alias)));
      const list = referenceList(file).all.all();
      for (const item of unresolvedNamed) {
        const reference = new Reference(file, list[item]);
        if (reference.isJsxPragma()) continue;
        const ident = reference.expr();
        if (ident !== null && isAllowed(alias, ident)) continue;
        const gone = pinned(
          cx.report(reference.span(), PREFER_GLOBAL_THIS).suggest(REPLACE_ALIAS, (fixer: File): Pinned<Fix> => {
            // `typeof window` doesn't throw if there's no `window`.
            let isTypeof: boolean;
            if (ident !== null) {
              isTypeof = !ident.isParenthesized();
              if (isTypeof) {
                const parent = ident.parent();
                isTypeof = parent.kind === NodeKind.Expr && parent.value.unaryOp() === UnOp.Typeof;
              }
            } else {
              isTypeof = false;
            }
            if (isTypeof) return pinned(fixerReplace(fixer, reference.span(), ["globalThis.", alias].join("")));
            return pinned(fixerReplace(fixer, reference.span(), "globalThis"));
          }),
        );
        gone.drop();
      }
    }
  }
}

const PREFER_GLOBAL_THIS: Message = Message.new(
  "",
  "Prefer `globalThis` over environment-specific global aliases like `window`, `self`, and `global`.",
);

const REPLACE_ALIAS: Message = Message.new("", "Replace the alias with `globalThis`.");

const WEB_WORKER_SPECIFIC_APIS: Lasting<string[]> = [
  "addEventListener",
  "removeEventListener",
  "dispatchEvent",
  "self",
  "location",
  "navigator",
  "onerror",
  "onlanguagechange",
  "onoffline",
  "ononline",
  "onrejectionhandled",
  "onunhandledrejection",
  "name",
  "postMessage",
  "onconnect",
];

const WINDOW_SPECIFIC_APIS: Lasting<string[]> = [
  "name",
  "locationbar",
  "menubar",
  "personalbar",
  "scrollbars",
  "statusbar",
  "toolbar",
  "status",
  "close",
  "closed",
  "stop",
  "focus",
  "blur",
  "frames",
  "length",
  "top",
  "opener",
  "parent",
  "frameElement",
  "open",
  "originAgentCluster",
  "postMessage",
  "onresize",
  "onblur",
  "onfocus",
  "onload",
  "onscroll",
  "onscrollend",
  "onwheel",
  "onbeforeunload",
  "onmessage",
  "onmessageerror",
  "onpagehide",
  "onpagereveal",
  "onpageshow",
  "onpageswap",
  "onunload",
  "addEventListener",
  "removeEventListener",
  "dispatchEvent",
  "event",
  "screen",
  "visualViewport",
  "moveTo",
  "moveBy",
  "resizeTo",
  "resizeBy",
  "innerWidth",
  "innerHeight",
  "outerWidth",
  "outerHeight",
  "scrollX",
  "pageXOffset",
  "scrollY",
  "pageYOffset",
  "scroll",
  "scrollTo",
  "scrollBy",
  "screenX",
  "screenLeft",
  "screenY",
  "screenTop",
  "screenWidth",
  "screenHeight",
  "devicePixelRatio",
];

const WINDOW_SPECIFIC_EVENTS: Lasting<string[]> = [
  "resize",
  "blur",
  "focus",
  "load",
  "scroll",
  "scrollend",
  "wheel",
  "beforeunload",
  "message",
  "messageerror",
  "pagehide",
  "pagereveal",
  "pageshow",
  "pageswap",
  "unload",
];

/** `window[a]`, and the properties that only `window` or only a worker's global object has. */
function isAllowed(alias: string, ident: Expr): boolean {
  const parent = ident.parent();
  if (parent.kind !== NodeKind.Expr) return false;
  const member = parent.value;
  if (ident.isParenthesized() || member.object()?.eq2(ident) !== true) return false;
  const property = member.memberName();
  if (!(property !== null && !member.isPrivateMember())) return member.tag() === ExprTag.Index;
  const property2 = property.name;
  if (alias === "self") return property2.isAny(WEB_WORKER_SPECIFIC_APIS);
  if (alias === "window" && !property2.isAny(WINDOW_SPECIFIC_APIS)) return false;
  if (alias === "window" && property2.isAny(["addEventListener", "removeEventListener", "dispatchEvent"])) {
    // As a callee, it's only allowed for `window`'s own events.
    const expr = nodeAsExpr(member.parent());
    const call = expr !== null && !member.isParenthesized() && !member.isChainRoot() ? expr : null;
    const call2 = call !== null ? call.asCall() : null;
    const call3 = call2 !== null && call2.callee().eq2(member) ? call2 : null;
    if (call3 === null) return true;
    const args = call3.args().first(Expr);
    const expr2 = args !== null && !args.isParenthesized() ? args : null;
    const name = expr2 !== null ? expr2.asString() : null;
    return name !== null && name.isAny(WINDOW_SPECIFIC_EVENTS);
  }
  if (alias === "window") return true;
  return false;
}
