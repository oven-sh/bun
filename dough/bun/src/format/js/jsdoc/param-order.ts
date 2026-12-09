"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric, isSame, isText } from "../../../../rust/bytes.ts";
import { USIZE_MAX } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, isSameList, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { trimUnicodeWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { usizeCmp } from "../../../common/answers.ts";
import { type Func, type Key, KeyKindTag, Modifier, Param, TypeParam } from "../../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import type { JSDocTag } from "../../../lint/ast/jsdoc.ts";
import type { Name } from "../../../lint/ast/name.ts";
import { nodeSpan } from "../../../lint/ast/node.ts";
import { StmtKindTag, VarDecl } from "../../../lint/ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChildNear } from "../../../lint/ast/walk.ts";
import type { File } from "../../../lint/runner.ts";
import { FLAGS_ASYNC, FLAGS_DEFAULT, FLAGS_EXPORT, FLAGS_OPTIONAL, FnKind, MemberKind, PropKind } from "../../../sema/hir.ts";

/**
 * `commentEnd` is the offset where the comment ends in `file`. This only reorders if every `@param` has a type and a
 * name, and the names match the parameters' names.
 */
export function reorderParamTags(effectiveTags: Lasting<[Pinned<JSDocTag>, Bytes][]>, file: File, commentEnd: u32): void {
  const paramStart = positionFrom(0, effectiveTags.length, i => {
    const kind = effectiveTags[i][1];
    return isText(kind, "param");
  });
  if (paramStart === null) return;
  const x = positionFrom(paramStart, effectiveTags.length, i => {
    const kind = effectiveTags[i][1];
    return !isText(kind, "param");
  });
  const paramEnd = x !== null ? paramStart + x : effectiveTags.length;
  if (paramEnd - paramStart < 2) return;
  const names = pinned(roomy<Bytes>(paramEnd - paramStart));
  for (let i = paramStart; i < paramEnd; i++) {
    const tag = effectiveTags[i][0];
    const typeNameComment = tag.typeNameComment();
    if (typeNameComment[0] !== null && typeNameComment[1] !== null) {
      const name = typeNameComment[1];
      names.push(name.parsed());
    } else {
      return;
    }
  }
  const func = functionAfterComment(file, commentEnd);
  const functionParams = func !== null ? pinned(parameterNames(func)) : pinned(new Vec<Bytes>());
  const holds =
    functionParams.length !== names.length ||
    isSameList(names.all(), functionParams.all(), (x, y) => isSame(x, y)) ||
    !names.all().every(x => functionParams.all().some(other => isSame(other, x)));
  if (holds) return;
  sortSliceByKey<[Pinned<JSDocTag>, Bytes], usize>(
    subarray(effectiveTags, paramStart, paramEnd),
    given => {
      const tag = given[0];
      const x = tag.typeNameComment()[1];
      const name = x !== null ? x.parsed() : NOTHING;
      const all = functionParams.all();
      return positionFrom(0, all.length, i => isSame(all[i], name)) ?? USIZE_MAX;
    },
    usizeCmp,
  );
}

/** Returns the function whose head starts right after the comment that ends at `commentEnd`. */
function functionAfterComment(file: File, commentEnd: u32): Func | null {
  if (commentEnd > file.hir.text.length) return null;
  const after = cut(file.hir.text, commentEnd);
  const start = (commentEnd + ((after.length - trimUnicodeWhitespaceStart(after).length) >>> 0)) >>> 0;
  let node: Node = { kind: NodeKind.File, value: file };
  for (;;) {
    let childAtStart: Node | null = null as Node | null;
    nodeForEachChildNear(node, start, child => {
      if (childAtStart === null && nodeSpan(child).containsOffset(start)) {
        childAtStart = child;
        return;
      }
    });
    const node2 = childAtStart;
    if (node2 === null) return null;
    node = node2;
    if (nodeSpan(node).start === start) {
      const func = functionWithKnownHead(node);
      if (func !== null) return func;
    }
  }
}

/**
 * Returns the function that `node` is or declares. oxfmt searches the text after the comment for the `(` of the
 * parameters, and only finds it after these heads.
 */
function functionWithKnownHead(node: Node): Func | null {
  switch (node.kind) {
    case NodeKind.Stmt: {
      const statement = node.value;
      if (areSkippedModifiers(statement.modifiers())) {
        const kind = statement.kind();
        switch (kind.kind) {
          case StmtKindTag.Fn:
            return kind.value;
          case StmtKindTag.Var: {
            const declarations = kind.value;
            // `const f = (a, b) => {}`
            const first = declarations.first(VarDecl);
            if (first === null) return null;
            const name = first.pat().asIdent();
            const hasPlainName = name !== null && isPlainName(name);
            const init = first.init();
            if (init === null) return null;
            const func = arrowFunction(init);
            return func !== null && hasPlainName && first.ty() === null ? func : null;
          }
          case StmtKindTag.Return: {
            const value = kind.value;
            // `return (a, b) => {}`
            if (value === null) return null;
            const func = arrowFunction(value);
            return func !== null && !func.isAsync() ? func : null;
          }
          default:
            return null;
        }
        break;
      }
      return null;
    }
    case NodeKind.Expr: {
      const kind = node.value.kind();
      if (kind.kind === ExprKindTag.Fn) {
        const func = kind.value;
        return func.kind() === FnKind.Expr ? func : null;
      }
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
        const { target, value } = kind;
        // `f = (a, b) => {}`
        const targetKind = target.kind();
        if (targetKind.kind === ExprKindTag.Ident) {
          const name = targetKind.value;
          if (isPlainName(name)) return arrowFunction(value);
        }
        return null;
      }
      return null;
    }
    case NodeKind.Member: {
      const member = node.value;
      if (areSkippedModifiers(member.modifiers()) && (member.flags() & FLAGS_OPTIONAL) === 0) {
        switch (member.kind()) {
          case MemberKind.Constructor:
          case MemberKind.ConstructSignature:
            return member.func();
          case MemberKind.Method:
            if (isPlainKey(member.key())) {
              const func = member.func();
              return func !== null && !func.isGenerator() ? func : null;
            }
            break;
          case MemberKind.Property:
            if (isPlainKey(member.key()) && member.ty() === null) {
              // `f = (a, b) => {}`
              const init = member.init();
              if (init === null) return null;
              return arrowFunction(init);
            }
            break;
        }
        return null;
      }
      return null;
    }
    case NodeKind.Prop: {
      const prop = node.value;
      if (prop.kind() === PropKind.Method && isPlainKey(prop.key())) {
        const func = prop.func();
        return func !== null && !func.isGenerator() ? func : null;
      }
      return null;
    }
    default:
      return null;
  }
}

/** True if the only modifiers are `export`, `default` and `async`, which oxfmt skips. */
function areSkippedModifiers(modifiers: List<Modifier>): boolean {
  return modifiers.every(Modifier, modifier => (modifier.flag() & (FLAGS_EXPORT | FLAGS_DEFAULT | FLAGS_ASYNC)) !== 0);
}

/** Returns `(a, b) => {}` if it isn't parenthesized and has no type parameters. */
function arrowFunction(e: Expr): Func | null {
  const it = e.asFn();
  return it !== null && it.isArrow() && it.typeParams().isEmpty(TypeParam) && !e.isParenthesized() ? it : null;
}

function isIdentifierByte(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === ch("_") || byte === ch("$");
}

/** True if the name is ASCII and isn't one of the skipped keywords. */
function isPlainName(name: Name): boolean {
  "use inline";
  const name2 = name.bytes();
  return name2.every(x => isIdentifierByte(x)) && !(isText(name2, "export") || isText(name2, "default") || isText(name2, "async"));
}

function isPlainKey(key: Key | null): boolean {
  const keyKind = key !== null ? key.kind : null;
  if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
    const name = keyKind.value;
    if (isPlainName(name)) return true;
  }
  return false;
}

/**
 * Returns what oxfmt takes to be the parameter names: the first word of each parameter, after any `...`. That's a
 * modifier if the parameter has one. A pattern yields no name.
 */
function parameterNames(func: Func): Vec<Bytes> {
  const thisParam = func.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = func.params().intoIter();
  const vec = pinned(new Vec<Bytes>());
  for (const item of all) {
    const text = item.text();
    const text2 = stripPrefix(text, "...") ?? text;
    let count = 0;
    for (const item of text2) {
      if (!isIdentifierByte(item)) break;
      count++;
    }
    if (count <= 0) continue;
    vec.push(cut(text2, 0, count));
  }
  for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
    const text = param.text();
    const text2 = stripPrefix(text, "...") ?? text;
    let count = 0;
    for (const item of text2) {
      if (!isIdentifierByte(item)) break;
      count++;
    }
    if (count <= 0) continue;
    vec.push(cut(text2, 0, count));
  }
  return vec.moved();
}
