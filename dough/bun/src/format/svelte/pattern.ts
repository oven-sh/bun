"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../../rust/bytes.ts";
import { failureOf } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { type Parse, parseCall } from "../html/js.ts";
import type { Stack } from "../stack.ts";
import { type Key, KeyKindTag, Param, Prop } from "../../lint/ast/decl.ts";
import { Expr, ExprKindTag } from "../../lint/ast/expr.ts";
import { body, slice } from "../../lint/ast/index.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../../lint/ast/pat.ts";
import { Stmt, StmtKindTag } from "../../lint/ast/stmt.ts";
import type { File } from "../../lint/runner.ts";
import { comments } from "../../lint/tokens/index.ts";
import { isIdentifierName } from "../../lint/utils/text.ts";
import { PropKind } from "../../sema/hir.ts";

class Expander implements Value {
  constructor(
    readonly file: File,
    readonly out: Inline<Pinned<Buf>>,
    readonly stack: Pinned<Stack>,
  ) {}

  push(this: Pinned<Expander>, text: Bytes): void {
    this.out.add(text);
  }

  /** Calls `write` for each item, with commas in between. */
  join<T, U extends { next(more: TClass): T | null; copy(): U }, TClass extends { fromRaw(file: File, id: u32): T }>(
    this: Pinned<Expander>,
    items: U,
    write: (a: Pinned<Expander>, b: T) => void,
    classOfT: TClass,
  ): void {
    const iterator: U = items.copy();
    let count = 0;
    for (let item: T | null = iterator.next(classOfT); item !== null; item = iterator.next(classOfT)) {
      const i = count++;
      if (i > 0) this.push(letters(","));
      write(this, item);
    }
  }

  /** Removes the leading space of what was written since `start`: `.slice(1)`. */
  removeFirstFrom(this: Pinned<Expander>, start: usize): void {
    "use inline";
    if (start < this.out.length) this.out.remove(start);
  }

  /**
   * Writes a property's key and the `:`. Before a pattern the plugin prints `key.name`, which a literal key
   * doesn't have, so it prints `undefined:`.
   */
  key(this: Pinned<Expander>, key: Key): void {
    const keyText = slice(this.file, key.innerSpan(this.file));
    if (key.isComputed()) {
      for (const item of [letters(" ["), keyText, letters("]:")] as const) this.push(item);
      return;
    }
    for (const item of [letters(" "), keyText, letters(":")] as const) this.push(item);
  }

  /** `left = right` */
  withDefault(this: Pinned<Expander>, pattern: Pat, default_: Expr | null): void {
    "use inline";
    this.pattern(pattern);
    if (default_ !== null) {
      this.push(letters(" ="));
      this.expression(default_);
    }
  }

  pattern(this: Pinned<Expander>, pattern: Pat): void {
    if (!this.stack.hasRoom()) return;
    const kind = pattern.kind();
    switch (kind.kind) {
      case PatKindTag.Missing:
        throw new ThrownPatternUnknown(true);
      case PatKindTag.Ident: {
        const name = kind.value;
        this.push(letters(" "));
        this.push(name.bytes());
        return;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        this.push(letters(" ["));
        const start = this.out.length;
        this.join(
          pinned(elements.iter()),
          (it: Pinned<Expander>, element: PatElem): void => {
            const elementPattern = element.pat();
            if (elementPattern === null) {
              it.push(letters(" "));
              return;
            }
            if (!element.isRest()) {
              it.withDefault(elementPattern, element.default());
              return;
            }
            it.push(letters(" ..."));
            const start = it.out.length;
            it.pattern(elementPattern);
            it.removeFirstFrom(start);
          },
          PatElem,
        );
        this.removeFirstFrom(start);
        this.push(letters("]"));
        return;
      }
      case PatKindTag.Object: {
        const properties = kind.value;
        this.push(letters(" {"));
        this.join(
          pinned(properties.iter()),
          (it: Pinned<Expander>, property: PatProp): void => {
            const value = property.value();
            const key = property.key();
            if (!(key !== null && !property.isRest())) {
              it.push(letters(" ..."));
              const start = it.out.length;
              it.pattern(value);
              it.removeFirstFrom(start);
              return;
            }
            const kind = key.kind;
            const kind2 = value.kind();
            const isShorthand =
              kind.kind === KeyKindTag.Ident && kind2.kind === PatKindTag.Ident && isSame(kind.value.bytes(), kind2.value.bytes());
            // The plugin also drops the key wherever there's a default, and where a computed key equals the
            // name: `b: c = 1` becomes `c = 1` and `[a]: a` becomes `a`.
            if (!isShorthand) it.key(key);
            it.withDefault(value, property.default());
          },
          PatProp,
        );
        this.push(letters(" }"));
        return;
      }
    }
  }

  /**
   * Writes a default value. The plugin only handles identifiers, literals, arrays and objects, and throws for
   * `a = -1`. This port prints anything else verbatim.
   */
  expression(this: Pinned<Expander>, e: Expr): void {
    const start = this.out.length;
    if (failureOf(() => this.knownExpression(e), ThrownPatternUnknown) instanceof ThrownPatternUnknown) {
      this.out.truncate(start);
      this.push(letters(" "));
      this.push(slice(this.file, e.outerSpan()));
    }
  }

  knownExpression(this: Pinned<Expander>, e: Expr): void {
    if (!this.stack.hasRoom()) return;
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
        this.push(letters(" "));
        this.push(e.text());
        return;
      case ExprKindTag.Array: {
        const elements = kind.value;
        this.push(letters(" ["));
        const start = this.out.length;
        this.join(
          pinned(elements.iter()),
          (it: Pinned<Expander>, element: Expr): void => {
            if (element.kind().kind === ExprKindTag.Missing) {
              it.push(letters(" "));
              return;
            }
            it.expression(element);
          },
          Expr,
        );
        this.removeFirstFrom(start);
        this.push(letters("]"));
        return;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        this.push(letters(" {"));
        this.join(
          pinned(properties.iter()),
          (it: Pinned<Expander>, property: Prop): void => {
            const key = property.key();
            const value = property.value();
            if (!(key !== null && value !== null)) throw new ThrownPatternUnknown(true);
            const kind = property.kind();
            if (!(kind === PropKind.Init || kind === PropKind.Shorthand)) throw new ThrownPatternUnknown(true);
            it.key(key);
            it.expression(value);
          },
          Prop,
        );
        this.push(letters(" }"));
        return;
      }
      default:
        throw new ThrownPatternUnknown(true);
    }
  }
}

export const BEFORE_PATTERN: Bytes = bytesOf("function _(");

export function patternPathOf(isTypescript: boolean): Bytes {
  "use inline";
  if (isTypescript) return letters("dummy.ts");
  return letters("dummy.js");
}

/** `key`'s span relative to the end of `BEFORE_PATTERN`, if the key is `name` and ends before `valueStart`. */
function repeatedKey(file: File, key: Key, name: Bytes, valueStart: u32): [usize, usize] | null {
  const span = key.innerSpan(file);
  const before = BEFORE_PATTERN.length;
  const kind = key.kind;
  return kind.kind === KeyKindTag.Ident && isSame(kind.value.bytes(), name) && !key.isComputed() && span.end <= valueStart
    ? [span.start - before, span.end - before]
    : null;
}

/**
 * Spans of the keys in `pattern` that equal the identifier after them, like the first `a` in `{ a: a }`. `expand`
 * drops such a key from a pattern and adds one to an object in a default: `{ b = { a } }` becomes
 * `{ b = { a: a } }`.
 */
export function repeatedKeys(parse: Parse, pattern: Bytes, isTypescript: boolean): Vec<[usize, usize]> {
  const keys = pinned(new Vec<[usize, usize]>());
  const program = pinned(concat(BEFORE_PATTERN, pattern, letters("\n) {}")));
  parseCall(parse, patternPathOf(isTypescript), program.bytes(), false, file => {
    const stmt = body(file).iter().next(Stmt);
    const stmtKind = stmt !== null ? stmt.kind() : null;
    if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Fn)) return;
    const function_ = stmtKind.value;
    const patterns = pinned(new Vec<Pat>());
    for (const param of function_.params().each(Param)) patterns.push(param.pat());
    const defaults = pinned(new Vec<Expr>());
    while (patterns.length > 0) {
      const pattern = patterns.pop();
      const kind = pattern.kind();
      switch (kind.kind) {
        case PatKindTag.Array: {
          const elements = kind.value;
          for (const element of elements.each(PatElem)) {
            const pat = element.pat();
            if (pat === null) continue;
            patterns.push(pat);
          }
          for (const element of elements.each(PatElem)) {
            const expr = element.default();
            if (expr === null) continue;
            defaults.push(expr);
          }
          break;
        }
        case PatKindTag.Object: {
          const properties = kind.value;
          for (const property of properties.each(PatProp)) {
            const value = property.value();
            patterns.push(value);
            const expr = property.default();
            if (expr !== null) defaults.push(expr);
            const key = property.key();
            const kind = value.kind();
            if (key !== null && kind.kind === PatKindTag.Ident) {
              const name = kind.value;
              const repeatedKey2 = repeatedKey(file, key, name.bytes(), value.span().start);
              if (repeatedKey2 !== null) keys.push(repeatedKey2);
            }
          }
          break;
        }
        case PatKindTag.Ident:
        case PatKindTag.Missing:
          break;
      }
    }
    while (defaults.length > 0) {
      const default_ = defaults.pop();
      const kind = default_.kind();
      if (kind.kind === ExprKindTag.Array) {
        const elements = kind.value;
        for (const element of elements.each(Expr)) defaults.push(element);
      } else if (kind.kind === ExprKindTag.Object) {
        const properties = kind.value;
        for (const property of properties.each(Prop)) {
          const key = property.key();
          const value = property.value();
          if (!(key !== null && value !== null)) continue;
          defaults.push(value);
          const kind = value.kind();
          if (kind.kind === ExprKindTag.Ident) {
            const name = kind.value;
            const repeatedKey2 = repeatedKey(file, key, name.bytes(), value.span().start);
            if (repeatedKey2 !== null) keys.push(repeatedKey2);
          }
        }
      }
    }
  });
  return keys.moved();
}

/** `_expandNode(pattern)` */
export function expand(parse: Parse, pattern: Bytes, isTypescript: boolean, stack: Pinned<Stack>): Buf {
  // Fast path: most patterns are a single identifier.
  if (isIdentifierName(pattern)) return concat(letters(" "), pattern);
  const program = pinned(concat(BEFORE_PATTERN, pattern, letters("\n) {}")));
  let expanded: Pinned<Buf> | null = null as Pinned<Buf> | null;
  parseCall(parse, patternPathOf(isTypescript), program.bytes(), false, (file: File): void => {
    if (file.hasParseErrors) return;
    const stmt = body(file).iter().next(Stmt);
    const stmtKind = stmt !== null ? stmt.kind() : null;
    if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Fn)) return;
    const function_ = stmtKind.value;
    const parameter = function_.params().iter().next(Param);
    if (parameter === null) return;
    // The plugin drops comments.
    if (comments(file).next() !== null) return;
    const expander = pinned(new Expander(file, new Buf(), stack));
    if (!(failureOf(() => expander.pattern(parameter.pat()), ThrownPatternUnknown) instanceof ThrownPatternUnknown)) {
      expanded = expander.out;
      return;
    }
  });
  const buf = expanded;
  return buf !== null ? buf.moved() : concat(letters(" "), pattern);
}

class ThrownPatternUnknown {
  constructor(readonly error: true) {}
}
