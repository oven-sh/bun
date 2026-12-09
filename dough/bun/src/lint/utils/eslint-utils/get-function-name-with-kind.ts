"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { type Func, type Key, KeyKindTag } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsStmt } from "../../ast/node.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { File } from "../../runner.ts";
import { skipTrivia, tokenLen } from "../../tokens/index.ts";
import { propertyNameOfKey } from "./get-property-name.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { FLAGS_ABSTRACT, FLAGS_ACCESSOR, FLAGS_DEFAULT, FnKind, MemberKind, PropKind } from "../../../sema/hir.ts";

/** `sourceCode.getText(key)`, which excludes a computed key's brackets. */
function keyText(key: Key, file: File): Bytes {
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Computed) return kind.value.text();
  if (kind.kind === KeyKindTag.ComputedString || kind.kind === KeyKindTag.ComputedNumber) {
    const start = skipTrivia(file.hir.text, (key.span(file).start + 1) >>> 0);
    const rest = start <= file.hir.text.length ? cut(file.hir.text, start) : NOTHING;
    const to = tokenLen(rest);
    return to <= rest.length ? cut(rest, 0, to) : NOTHING;
  }
  return slice(file, key.span(file));
}

/** The identifier that a function expression is assigned to, as its value or default value. */
function assignedName(e: Expr): Name | null {
  const parent = e.parent();
  switch (parent.kind) {
    case NodeKind.VarDecl:
      return parent.value.pat().asIdent();
    case NodeKind.Param:
      return parent.value.pat().asIdent();
    case NodeKind.PatElem: {
      const element = parent.value;
      const pat = element.pat();
      if (pat === null) return null;
      return pat.asIdent();
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      if (prop.default()?.eq2(e) === true) return prop.value().asIdent();
      break;
    }
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const assign = parent2.asAssign();
      if (assign !== null) {
        const target = assign[1];
        return target.asIdent();
      }
      return null;
    }
  }
  return null;
}

/**
 * eslint-utils' `getFunctionNameWithKind`: `"async function 'foo'"`, `"static method 'foo'"`,
 * `"private getter #foo"`, `"arrow function 'foo'"`, `"constructor"`, ..
 *
 * This isn't ESLint's own `astUtils.getFunctionNameWithKind`, which words some of these
 * differently. typescript-eslint's rules use this one.
 *
 * `withKeyText` replaces upstream's optional `sourceCode` argument. With it, a computed key
 * whose value isn't known is printed as source text: `"method [foo]"`.
 */
export function getFunctionNameWithKind(func: Func, withKeyText: boolean): Buf {
  const file = func.file;
  const owner = func.owner();
  // The key and the kind's name of the `Property`, `MethodDefinition` or `PropertyDefinition`
  // whose value is the function.
  let property: [Key | null, string] | null = null;
  let isStatic: boolean = false;
  if (owner.kind === NodeKind.Member && (owner.value.flags() & FLAGS_ABSTRACT) === 0) {
    const member = owner.value;
    isStatic = member.isStatic();
    switch (member.kind()) {
      case MemberKind.Constructor:
        if (!isStatic) return Buf.ofText("constructor");
        return Buf.ofText("static method 'constructor'");
      case MemberKind.Getter:
        property = [member.key(), "getter"];
        break;
      case MemberKind.Setter:
        // `"constructor"<T>() {}`
        property = [member.key(), "setter"];
        break;
      case MemberKind.Method:
        if (!isStatic) {
          const key = member.key();
          if (key !== null && !key.isComputed() && key.is("constructor")) return Buf.ofText("constructor");
        }
        property = [member.key(), "method"];
        break;
    }
  } else if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Prop && parent.value.value()?.eq2(e) === true && !parent.value.isJsxAttribute()) {
      const prop = parent.value;
      const propKind = prop.kind();
      const kind = propKind === PropKind.Getter ? "getter" : propKind === PropKind.Setter ? "setter" : "method";
      property = [prop.key(), kind];
    } else if (parent.kind === NodeKind.Member) {
      const member = parent.value;
      if (member.init()?.eq2(e) === true && (member.flags() & FLAGS_ACCESSOR) === 0) {
        isStatic = member.isStatic();
        property = [member.key(), "method"];
      }
    }
  }
  const words = pinned(new Buf());
  if (isStatic) {
    const all: Lasting<Bytes[]> = [letters("static")];
    if (words.length !== 0) words.push(ch(" "));
    for (const item of all) words.add(item);
  }
  const key = property;
  if (key !== null && key[0] !== null) {
    const key2 = key[0];
    if (key2.isPrivate()) {
      const all: Lasting<Bytes[]> = [letters("private")];
      if (words.length !== 0) words.push(ch(" "));
      for (const item of all) words.add(item);
    }
  }
  if (func.isAsync()) {
    const all: Lasting<Bytes[]> = [letters("async")];
    if (words.length !== 0) words.push(ch(" "));
    for (const item of all) words.add(item);
  }
  if (func.isGenerator()) {
    const all: Lasting<Bytes[]> = [letters("generator")];
    if (words.length !== 0) words.push(ch(" "));
    for (const item of all) words.add(item);
  }
  if (property !== null) {
    const [key, kind] = property;
    const all: Lasting<Bytes[]> = [bytesNear(kind)];
    const text = all;
    if (words.length !== 0) words.push(ch(" "));
    for (const item of text) words.add(item);
    if (key === null) return words.moved();
    const keyKind = key.kind;
    if (keyKind.kind === KeyKindTag.Private) {
      const name = keyKind.value;
      const bytess: Lasting<Bytes[]> = [name.bytes()];
      if (words.length !== 0) words.push(ch(" "));
      for (const item of bytess) words.add(item);
    } else {
      const name = propertyNameOfKey(key, null);
      if (name !== null && cowDeref_U8s(name).length !== 0) {
        const bytess: Lasting<Bytes[]> = [letters("'"), cowDeref_U8s(name), letters("'")];
        if (words.length !== 0) words.push(ch(" "));
        for (const item of bytess) words.add(item);
      } else if (withKeyText) {
        const text = keyText(key, file);
        if (!containsChar(text, 10)) {
          const bytess: Lasting<Bytes[]> = [letters("["), text, letters("]")];
          if (words.length !== 0) words.push(ch(" "));
          for (const item of bytess) words.add(item);
        }
      }
    }
    return words.moved();
  }
  if (func.kind() === FnKind.Arrow) {
    const all: Lasting<Bytes[]> = [letters("arrow")];
    if (words.length !== 0) words.push(ch(" "));
    for (const item of all) words.add(item);
  }
  const all: Lasting<Bytes[]> = [letters("function")];
  if (words.length !== 0) words.push(ch(" "));
  for (const item of all) words.add(item);
  const name = func.getName();
  if (name !== null) {
    const bytess: Lasting<Bytes[]> = [letters("'"), name.bytes(), letters("'")];
    if (words.length !== 0) words.push(ch(" "));
    for (const item of bytess) words.add(item);
  } else {
    if (owner.kind === NodeKind.Expr) {
      const e = owner.value;
      const name = assignedName(e);
      if (name !== null) {
        const bytess: Lasting<Bytes[]> = [letters("'"), name.bytes(), letters("'")];
        if (words.length !== 0) words.push(ch(" "));
        for (const item of bytess) words.add(item);
      } else {
        const stmt = nodeAsStmt(e.parent());
        const stmtKind = stmt !== null ? stmt.kind() : null;
        if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportDefault) {
          const bytess: Lasting<Bytes[]> = [letters("'default'")];
          if (words.length !== 0) words.push(ch(" "));
          for (const item of bytess) words.add(item);
        }
      }
    } else {
      if (owner.kind === NodeKind.Stmt && (owner.value.flags() & FLAGS_DEFAULT) !== 0) {
        const bytess: Lasting<Bytes[]> = [letters("'default'")];
        if (words.length !== 0) words.push(ch(" "));
        for (const item of bytess) words.add(item);
      }
    }
  }
  return words.moved();
}
