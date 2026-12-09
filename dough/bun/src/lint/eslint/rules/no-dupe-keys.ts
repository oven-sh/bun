"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { vecExprFlagsDefault } from "../../../common/answers.ts";
import { KeyKindTag, Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import { getStaticKeyName } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { type Cow, OfCowU8s, cowDefault_739, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate keys in object literals. */
export class NoDupeKeys implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-dupe-keys", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Object]);
  }

  check(object: Expr, cx: Pinned<Cx<NoDupeKeys, Pinned<HashMap<Cow<Bytes, Pinned<Buf>>, [u8, Span], typeof OfCowU8s>>>>): void {
    const props = object.asObject();
    if (props === null) return;
    if (props.getLen(Prop) < 2 || !mayHaveSameName(props)) return;
    cx.state.clear();
    let isPattern: boolean | null = null;
    for (const prop of props.each(Prop)) {
      const kind = prop.kind();
      let defines: u8;
      switch (kind) {
        case PropKind.Spread:
          continue;
        case PropKind.Getter:
          defines = GET;
          break;
        case PropKind.Setter:
          defines = SET;
          break;
        default:
          defines = GET | SET;
          break;
      }
      const key = prop.key();
      if (key === null) continue;
      const name = getStaticKeyName(key);
      if (name === null) continue;
      // `__proto__: value` sets the prototype and doesn't define a property.
      if (prop.kind() === PropKind.Init && !key.isComputed() && isText(cowDeref_U8s(name), "__proto__")) continue;
      const here = key.innerSpan(cx.base.file);
      const isOxlint = cx.base.file.language.isOxlint;
      const entry = cx.state.entry(name);
      let one: One<[u8, Span]>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        one = oneOf(it.rows.values.room, at);
      } else {
        const it = entry.value;
        const at = it.rows.add(it.hash, it.key, [0, here]);
        one = oneOf(it.rows.values.room, at);
      }
      const isDuplicate = (one[0][0] & defines) !== 0;
      one[0] = [one[0][0] | defines, one[0][1]];
      // oxlint reports at the previous key with that name.
      const first = one[0][1];
      let reportSpan: Span;
      if (isOxlint) {
        const old = one[0][1];
        one[0] = [one[0][0], here];
        reportSpan = old;
      } else {
        reportSpan = here;
      }
      if (!isDuplicate) continue;
      if (isPattern === null) isPattern = isAssignmentTarget(object);
      if (isPattern) return;
      const report = pinned(cx.report(reportSpan, UNEXPECTED));
      const staticKeyName = getStaticKeyName(key);
      const gone = pinned(
        report
          .data("name", staticKeyName ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault))
          .hintWith(() => `The last one wins. The first is on line ${lineOf(cx.base.file, first.start)}.`)
          .labelsWith(labels => {
            labels.push(here, "and duplicated here");
          }),
      );
      gone.drop();
    }
  }

  static new(given: Lasting<Json[]>): NoDupeKeys {
    return new NoDupeKeys();
  }

  start(given: File): Pinned<HashMap<Cow<Bytes, Pinned<Buf>>, [u8, Span], typeof OfCowU8s>> | null {
    "use inline";
    return HashMap.default2(OfCowU8s);
  }

  onExpr(object: Expr, cx: Pinned<Cx<NoDupeKeys, Pinned<HashMap<Cow<Bytes, Pinned<Buf>>, [u8, Span], typeof OfCowU8s>>>>): void {
    this.check(object, cx);
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Duplicate key '{{name}}'.");
const GET: u8 = 1 << 0;
const SET: u8 = 1 << 1;

/** True if two of `props` may have the same name. Static names are compared by their atom numbers. */
function mayHaveSameName(props: List<Prop>): boolean {
  // One bit per name seen so far, picked by its atom number. Names with different bits differ.
  let names: Wide = new Wide(0n, 0n);
  for (const prop of props.each(Prop)) {
    const key = prop.key();
    const keyKind = key !== null ? key.kind : null;
    if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) return true;
    if (!((keyKind !== null && keyKind.kind === KeyKindTag.Private) || keyKind === null)) {
      if (!(
        keyKind !== null &&
        (keyKind.kind === KeyKindTag.Ident ||
          keyKind.kind === KeyKindTag.String ||
          keyKind.kind === KeyKindTag.Number ||
          keyKind.kind === KeyKindTag.ComputedString ||
          keyKind.kind === KeyKindTag.ComputedNumber)
      ))
        unreachable();
      const name = keyKind.value;
      const bit: Wide = new Wide(1n, 0n).shl(name.atom % 128);
      if (!names.and(bit).isZero()) return mayHaveSameNameAmongFew(props);
      names = names.or(bit);
    }
  }
  return false;
}

function mayHaveSameNameAmongFew(props: List<Prop>): boolean {
  const names = pinned(new Vec<u32>(64));
  for (const prop of props.each(Prop)) {
    const key = prop.key();
    const keyKind = key !== null ? key.kind : null;
    if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) return true;
    if (!((keyKind !== null && keyKind.kind === KeyKindTag.Private) || keyKind === null)) {
      if (keyKind !== null && names.length === 16) return true;
      if (!(
        keyKind !== null &&
        (keyKind.kind === KeyKindTag.Ident ||
          keyKind.kind === KeyKindTag.String ||
          keyKind.kind === KeyKindTag.Number ||
          keyKind.kind === KeyKindTag.ComputedString ||
          keyKind.kind === KeyKindTag.ComputedNumber)
      ))
        unreachable();
      const name = keyKind.value;
      const name2 = name.atom;
      if (names.all().includes(name2)) return true;
      names.push(name2);
    }
  }
  return false;
}
