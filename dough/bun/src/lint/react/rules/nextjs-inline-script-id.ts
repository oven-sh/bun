"use on demand";
"use among threads";
import { Ref } from "../../../../rust/core.ts";
import { either } from "../../../../rust/lists.ts";
import { ImportSpec, type Key, KeyKindTag, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { NEXT_SCRIPT_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that all `next/script` components with inline content or `dangerouslySetInnerHTML` must have an `id` prop. */
export class InlineScriptId implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "inline-script-id", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(given: Lasting<Json[]>): InlineScriptId {
    return new InlineScriptId();
  }

  start(file: File): true | null {
    if (!mentionsBit(file, NEXT_SCRIPT_BIT) || !file.hasExprs([ExprTag.Jsx])) return null;
    return true;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<InlineScriptId>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    const local = import_.default();
    if (!(local !== null && import_.spec().is("next/script"))) return;
    const isType = import_.isTypeOnly() || import_.named().some(ImportSpec, it => it.isTypeOnly() && it.local().name.eq2(local.name));
    const it = nodeScope({ kind: NodeKind.Stmt, value: import_.stmt() }).getName(local.name);
    let symbol2: SemanticSymbol | null;
    if (it !== null) {
      let holds: boolean = !isType;
      if (holds) {
        const file = it.file;
        const variable = it.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const file2 = it.file;
        const variable2 = it.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
        let found: Declaration | null = null;
        for (const decl of decls) {
          found = newDeclaration(file2, decl);
          break;
        }
        if (found !== null && (found.kind === DeclarationTag.ImportDefault || found.kind === DeclarationTag.ImportNamespace)) {
          holds = found.value.eq(import_);
        } else if (found !== null && found.kind === DeclarationTag.ImportSpec) {
          holds = found.value.import().eq(import_);
        } else {
          holds = false;
        }
      }
      symbol2 = holds ? it : null;
    } else {
      symbol2 = null;
    }
    const all: Lasting<SemanticSymbol[]> = symbol2 !== null ? [symbol2] : [];
    for (const part of all) {
      const ofVariable = referenceList(part.file).ofVariable(part.index);
      const list = referenceList(part.file).all.all();
      for (const item of ofVariable) {
        const f = (reference: Reference): [Expr, Jsx] | null => {
          const name = reference.expr();
          if (name === null) return null;
          const parent = name.parent();
          if (parent.kind === NodeKind.Expr) {
            const element = parent.value;
            const kind = element.kind();
            if (kind.kind === ExprKindTag.Jsx) {
              const jsx = kind.value;
              if (jsx.tag()?.eq2(name) === true) return [name, jsx];
            }
            return null;
          }
          return null;
        };
        const expr = f(new Reference(part.file, list[item]));
        if (expr === null) continue;
        const [name, jsx] = expr;
        const props = propNames(jsx);
        if (props !== null && !props.hasId && (props.hasDangerouslySetInnerHtml || jsx.childrenWithWhitespace().next() !== null))
          cx.report(name, INLINE_SCRIPT_ID).drop();
      }
    }
  }
}

const INLINE_SCRIPT_ID: Message = Message.new("", "`next/script` components with inline content must specify an `id` attribute.");

class PropNames implements Value {
  constructor(
    readonly hasId: boolean,
    readonly hasDangerouslySetInnerHtml: boolean,
  ) {}

  withHasId(value: boolean): PropNames {
    "use inline";
    return new PropNames(value, this.hasDangerouslySetInnerHtml);
  }

  withHasDangerouslySetInnerHtml(value: boolean): PropNames {
    "use inline";
    return new PropNames(this.hasId, value);
  }

  static default(): PropNames {
    return new PropNames(false, false);
  }

  insert(key: Key | null): PropNames {
    let self: PropNames = this;
    const keyKind = key !== null ? key.kind : null;
    if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
      const name = keyKind.value;
      const more = name.is("id");
      self = self.withHasId(either(self.hasId, more));
      const nameMore = name.is("dangerouslySetInnerHTML");
      self = self.withHasDangerouslySetInnerHtml(either(self.hasDangerouslySetInnerHtml, nameMore));
      return self;
    }
    return self;
  }
}

/** Returns `null` if anything other than an object literal is spread. */
function propNames(jsx: Jsx): PropNames | null {
  let names = PropNames.default();
  for (const attribute of jsx.attrs().each(Prop)) {
    if (attribute.kind() !== PropKind.Spread) {
      const ref = new Ref<PropNames>(names);
      ref.value = ref.value.insert(attribute.key());
      names = ref.value;
      continue;
    }
    const expr = attribute.value();
    if (expr === null) return null;
    const kind = expr.kind();
    if (kind.kind !== ExprKindTag.Object) return null;
    const properties = kind.value;
    for (const it of properties.each(Prop)) {
      const ref = new Ref<PropNames>(names);
      ref.value = ref.value.insert(it.key());
      names = ref.value;
    }
  }
  return names;
}
