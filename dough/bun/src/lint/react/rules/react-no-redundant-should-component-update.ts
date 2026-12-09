"use on demand";
"use among threads";
import { type Bytes, NOTHING, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { letters } from "dough";
import { type Class, Member } from "../../ast/decl.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { staticName } from "../../oxlint/ast-util.ts";
import { isPragmaMemberOrIdentifier } from "../react.ts";
import { getPropertyName, nameOfKey } from "../util-ast.ts";
import { Pragmas, isPureComponent } from "../util-component-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { estreeParent } from "../../utils/estree-compat.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const SHOULD_COMPONENT_UPDATE_BIT: u32 = bitOfName("shouldComponentUpdate");
const SHOULD_COMPONENT_UPDATE_BIT_2: u32 = bitOfName("#shouldComponentUpdate");
const PURE_COMPONENT_BIT: u32 = bitOfName("PureComponent");

/** Disallow usage of shouldComponentUpdate when extending React.PureComponent */
export class NoRedundantShouldComponentUpdate implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-redundant-should-component-update", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().classes();
  }

  static new(given: Lasting<Json[]>): NoRedundantShouldComponentUpdate {
    return new NoRedundantShouldComponentUpdate();
  }

  start(file: File): State | null {
    const isOxlint = file.language.isOxlint;
    // upstream treats a private name like the plain name.
    const hasMethod = mentionsBit(file, SHOULD_COMPONENT_UPDATE_BIT) || (!isOxlint && mentionsBit(file, SHOULD_COMPONENT_UPDATE_BIT_2));
    if (!hasMethod || !mentionsBit(file, PURE_COMPONENT_BIT)) return null;
    return new State(!isOxlint ? Pragmas.new(file) : null);
  }

  onClass(class_: Class, cx: Pinned<Cx<NoRedundantShouldComponentUpdate, State>>): void {
    const pragmas = cx.state.pragmas;
    const isPure =
      pragmas !== null
        ? isPureComponent(class_, pragmas)
        : isSomeAnd(class_.extends(), extends2 => isPragmaMemberOrIdentifier(extends2, ["PureComponent"]));
    if (!isPure) return;
    const isOxlint = cx.state.pragmas === null;
    const found = class_.members().find(Member, member => {
      if (isOxlint) {
        // oxlint uses the key's static value, upstream its `name`.
        const key = member.key();
        const name = key !== null ? staticName(key) : null;
        return name !== null && name.is("shouldComponentUpdate");
      }
      const propertyName = getPropertyName({ kind: NodeKind.Member, value: member });
      return propertyName !== null && isText(propertyName, "shouldComponentUpdate");
    });
    if (found === null) return;
    const name2 = class_.getName();
    const bytes = name2 !== null ? name2.bytes() : null;
    const name = bytes ?? nameOfParent(class_, isOxlint) ?? NOTHING;
    // oxlint reports the key.
    const key = found.key();
    if (key !== null && isOxlint) cx.report(key.innerSpan(cx.base.file), OXLINT).data("component_name", name).drop();
    else cx.report(class_.estreeSpan(), NO_SHOULD_COMP_UPDATE).data("component", name).drop();
  }
}

const NO_SHOULD_COMP_UPDATE: Message = Message.new(
  "noShouldCompUpdate",
  "{{component}} does not need shouldComponentUpdate when extending React.PureComponent.",
);

const OXLINT: Message = Message.new("", "{{component_name}} does not need `shouldComponentUpdate` when extending `React.PureComponent`.");

export class State implements Value {
  constructor(
    /** `null` for oxlint, whose only pragma is `React`. */
    readonly pragmas: Pragmas | null,
  ) {}
}

/** `node.parent.id.name`, which is `undefined` if that isn't an identifier. `null` if the parent has no `id`. */
function nameOfParent(class_: Class, isOxlint: boolean): Bytes | null {
  const expr = nodeAsExpr(class_.owner());
  if (expr === null) return null;
  const parent = estreeParent({ kind: NodeKind.Class, value: class_ });
  let name: Bytes | null;
  matched: {
    switch (parent.kind) {
      case NodeKind.VarDecl: {
        const declarator = parent.value;
        if (declarator.init()?.eq2(expr) === true) {
          // `var Foo = class extends PureComponent {}`
          const ident = declarator.pat().asIdent();
          name = ident !== null ? ident.bytes() : null;
          break matched;
        }
        break;
      }
    }
    if (isOxlint) return null;
    switch (parent.kind) {
      case NodeKind.Class: {
        const parent2 = parent.value;
        if (parent2.extends()?.eq2(expr) === true) {
          const name = parent2.getName();
          return name !== null ? name.bytes() : null;
        }
        break;
      }
      case NodeKind.EnumMember: {
        const member = parent.value;
        const key = member.key();
        name = key !== null ? nameOfKey(key) : null;
        break matched;
      }
    }
    return null;
  }
  // oxlint's AST has a node for parentheses, and it has no name for a pattern.
  if (isOxlint) return name !== null && !expr.isParenthesized() ? name : null;
  return name ?? letters("undefined");
}
