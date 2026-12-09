import { fixedOf } from "dough";
import { display, isSame, isText } from "../rust/bytes.ts";
import { Ref } from "../rust/core.ts";
import { Failure, ThrownFailure, hasStack } from "./base/failure.ts";
import { T } from "./ast-lexer-tables.ts";
import { Level } from "./ast-op.ts";
import { Property, PropertyKind } from "./ast-g.ts";
import { JSXRuntime } from "./options-types-jsx.ts";
import { skipTypeScriptTypeArguments } from "./parse-skip-typescript-3.ts";
import { ENUM_SET_PROPERTY_NONE, JSXElementFlag, locDefault } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EJSXElement, ESpread, JSXSpecialProp, jSXSpecialPropFromBytes } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { loc } from "./parser-lexer.ts";
import { expected, next, raw, unexpected } from "./parser-lexer-3.ts";
import { expectJsxElementChild, nextInsideJsxElement, nextJsxElementChild, range, toEString } from "./parser-lexer-4.ts";
import { JSXTag, jSXTagDataAsExpr } from "./parser-parser.ts";
import { parseExpr, parseJsxPropValueIdentifier } from "./parser-parse.ts";
import { MetadataKind } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import { loadNameFromRef, newExprEBoolean, newExprEJSXElement, newExprESpread, newExprEString } from "./parser-p-3.ts";
import { NO_EXPRS, NO_PROPERTYS } from "./tables.ts";

export function parseJsxElement(p: P, loc2: Loc): Expr {
  const p2 = p;
  // Nested child elements (`<a><b><c>...`) recurse back into this function,
  // so guard the stack the same way the other recursive parse entry points do.
  if (!hasStack()) throw new ThrownFailure(Failure.StackOverflow);
  if (p.scanOnly) p2.needsJsxImport = true;
  const tag = JSXTag.parseP(p2);
  // The tag may have TypeScript type arguments: "<Foo<T>/>"
  if (p.typescript) {
    // Pass a flag to the type argument skipper because we need to call
    skipTypeScriptTypeArguments(true, false, p2);
  }
  const previousStringWithBackslashLoc = new Ref<Loc>(locDefault());
  let properties: Fixed<Property> = NO_PROPERTYS;
  let keyPropI: i32 = -1;
  let flags: u8 = 0;
  let startTag: Expr | null = null;
  let canBeInlined: boolean = false;
  // Fragments don't have props
  // Fragments of the form "React.Fragment" are not parsed as fragments.
  const t = jSXTagDataAsExpr(tag.data);
  if (t !== null) {
    startTag = t;
    canBeInlined = p2.options.features.jsxOptimizationInline;
    let spreadLoc: Loc = -1;
    const props: Property[] = [];
    let firstSpreadPropI: i32 = -1;
    let i: i32 = 0;
    for (;;) {
      if (p2.lexer.is(T.TIdentifier)) {
        // `i` must be incremented whenever this arm pushes a property.
        // The early `continue` for an ignored bare `key` prop
        // intentionally skips the increment: no property is pushed there, so
        // `key_prop_i`/`first_spread_prop_i` stay valid indices into `props`.
        // Parse the prop name
        const keyRange = range(p2.lexer);
        const propNameLiteral = p2.lexer.identifier;
        const specialProp: JSXSpecialProp = jSXSpecialPropFromBytes(propNameLiteral) ?? JSXSpecialProp.Any;
        nextInsideJsxElement(p2.lexer);
        if (specialProp === JSXSpecialProp.Key) {
          // <ListItem key>
          if (!p2.lexer.is(T.TEquals)) {
            // Unlike Babel, we're going to just warn here and move on.
            p2.log.warningAt(p2.source, keyRange.loc, '"key" prop ignored. Must be a string, number or symbol.');
            continue;
          }
          keyPropI = i;
        }
        const propName = newExprEString(p2, EString.init(propNameLiteral), keyRange.loc);
        // Parse the value
        let value: Expr;
        if (!p2.lexer.is(T.TEquals)) {
          value = newExprEBoolean(p2, true, keyRange.loc + keyRange.len);
        } else {
          canBeInlined = false;
          value = parseJsxPropValueIdentifier(p2, previousStringWithBackslashLoc);
        }
        props.push(
          new Property(null, PropertyKind.Normal, ENUM_SET_PROPERTY_NONE, null, NO_EXPRS, propName, value, { kind: MetadataKind.MNone }),
        );
        i++;
      } else if (p2.lexer.is(T.TOpenBrace)) {
        // This arm must increment `i` once before exiting.
        // Use Next() not ExpectInsideJSXElement() so we can parse "..."
        next(p2.lexer);
        switch (p2.lexer.token as T) {
          case T.TDotDotDot: {
            next(p2.lexer);
            canBeInlined = false;
            if (firstSpreadPropI === -1) firstSpreadPropI = i;
            spreadLoc = loc(p2.lexer);
            const value = parseExpr(p2, Level.Comma);
            props.push(
              new Property(null, PropertyKind.Spread, ENUM_SET_PROPERTY_NONE, null, NO_EXPRS, null, value, { kind: MetadataKind.MNone }),
            );
            break;
          }
          case T.TIdentifier: {
            canBeInlined = false;
            // we need to figure out what the key they mean is
            // to do that, we must determine the key name
            const expr = parseExpr(p2, Level.Lowest);
            let key: Expr;
            brk: {
              const data = expr.data;
              switch (data.kind) {
                case ExprTag.EImportIdentifier: {
                  const ident = data.value;
                  key = newExprEString(p2, EString.init(loadNameFromRef(p2, ident)), expr.loc);
                  break brk;
                }
                case ExprTag.ECommonjsExportIdentifier: {
                  const ident = data.value;
                  key = newExprEString(p2, EString.init(loadNameFromRef(p2, ident)), expr.loc);
                  break brk;
                }
                case ExprTag.EIdentifier: {
                  const ident = data.value;
                  key = newExprEString(p2, EString.init(loadNameFromRef(p2, ident)), expr.loc);
                  break brk;
                }
                case ExprTag.EDot: {
                  const dot = data.value;
                  key = newExprEString(p2, EString.init(dot.name), dot.nameLoc);
                  break brk;
                }
                case ExprTag.EIndex: {
                  const index = data.value;
                  const data2 = index.index.data;
                  if (data2.kind === ExprTag.EString) {
                    key = index.index;
                    break brk;
                  }
                  break;
                }
              }
              // If we get here, it's invalid
              p2.log.errorAt(p2.source, expr.loc, "Invalid JSX prop shorthand, must be identifier, dot or string");
              throw new ThrownFailure(Failure.SyntaxError);
            }
            props.push(
              new Property(null, PropertyKind.Normal, ENUM_SET_PROPERTY_NONE, null, NO_EXPRS, key, expr, { kind: MetadataKind.MNone }),
            );
            break;
          }
          case T.TStringLiteral: {
            const keyLoc = loc(p2.lexer);
            const keyStr = toEString(p2.lexer);
            const key = newExprEString(p2, keyStr, keyLoc);
            next(p2.lexer);
            props.push(
              new Property(null, PropertyKind.Normal, ENUM_SET_PROPERTY_NONE, null, NO_EXPRS, key, key, { kind: MetadataKind.MNone }),
            );
            break;
          }
          default:
            unexpected(p2.lexer);
        }
        nextInsideJsxElement(p2.lexer);
        i++;
      } else {
        break;
      }
    }
    const isKeyAfterSpread = keyPropI > -1 && firstSpreadPropI > -1 && keyPropI > firstSpreadPropI;
    if (isKeyAfterSpread) flags |= 1 << JSXElementFlag.IsKeyAfterSpread;
    properties = fixedOf(props);
    if (isKeyAfterSpread && p2.options.jsx.runtime === JSXRuntime.Automatic && !p2.hasClassicRuntimeWarned) {
      p2.log.warningAt(p2.source, spreadLoc, '"key" prop after a {...spread} is deprecated in JSX. Falling back to classic runtime.');
      p2.hasClassicRuntimeWarned = true;
    }
  }
  // People sometimes try to use the output of "JSON.stringify()" as a JSX
  // attribute when automatically-generating JSX code. Doing so is incorrect
  // because JSX strings work like XML instead of like JS (since JSX is XML-in-
  // JS). Specifically, using a backslash before a quote does not cause it to
  // be escaped:
  //
  //   JSX ends the "content" attribute here and sets "content" to 'some so-called \\'
  //                                          v
  //         <Button content="some so-called \"button text\"" />
  //                                                      ^
  //       There is no "=" after the JSX attribute "text", so we expect a ">"
  //
  // This code special-cases this error to provide a less obscure error message.
  if (p2.lexer.is(T.TSyntaxError) && isText(raw(p2.lexer), "\\") && previousStringWithBackslashLoc.value > 0) {
    const r = range(p2.lexer);
    // Not dealing with this right now.
    p2.log.error(p2.source, r, "Invalid JSX escape - use XML entity codes quotes or pass a JavaScript string instead");
    throw new ThrownFailure(Failure.SyntaxError);
  }
  // A slash here is a self-closing element
  if (p2.lexer.is(T.TSlash)) {
    const closeTagLoc = loc(p2.lexer);
    nextInsideJsxElement(p2.lexer);
    if (!p2.lexer.is(T.TGreaterThan)) expected(p2.lexer, T.TGreaterThan);
    return newExprEJSXElement(p2, new EJSXElement(startTag, properties, NO_EXPRS, keyPropI, flags, closeTagLoc), loc2);
  }
  // Use ExpectJSXElementChild() so we parse child strings
  expectJsxElementChild(p2.lexer, T.TGreaterThan);
  const children: Expr[] = [];
  for (;;) {
    switch (p2.lexer.token as T) {
      case T.TStringLiteral: {
        const eString = toEString(p2.lexer);
        children.push(newExprEString(p2, eString, loc2));
        nextJsxElementChild(p2.lexer);
        break;
      }
      case T.TOpenBrace: {
        // Use Next() instead of NextJSXElementChild() here since the next token is an expression
        next(p2.lexer);
        const isSpread = p2.lexer.is(T.TDotDotDot);
        if (isSpread) next(p2.lexer);
        // The expression is optional, and may be absent
        if (!p2.lexer.is(T.TCloseBrace)) {
          if (canBeInlined) canBeInlined = false;
          let item: Expr = parseExpr(p2, Level.Lowest);
          if (isSpread) item = newExprESpread(p2, new ESpread(item), loc2);
          children.push(item);
        }
        // Use ExpectJSXElementChild() so we parse child strings
        expectJsxElementChild(p2.lexer, T.TCloseBrace);
        break;
      }
      case T.TLessThan: {
        const lessThanLoc = loc(p2.lexer);
        nextInsideJsxElement(p2.lexer);
        if (!p2.lexer.is(T.TSlash)) {
          const child = parseJsxElement(p2, lessThanLoc);
          children.push(child);
          // The call to parseJSXElement() above doesn't consume the last
          // TGreaterThan because the caller knows what Next() function to call.
          // Use NextJSXElementChild() here since the next token is an element
          // child.
          nextJsxElementChild(p2.lexer);
          continue;
        }
        // This is the closing element
        nextInsideJsxElement(p2.lexer);
        const endTag = JSXTag.parseP(p2);
        if (!isSame(endTag.name, tag.name)) {
          p2.log.errorWithNote(
            p2.source,
            endTag.range,
            `Expected closing JSX tag to match opening tag "<${display(tag.name)}>"`,
            "Opening tag here:",
            tag.range,
          );
          throw new ThrownFailure(Failure.SyntaxError);
        }
        if (!p2.lexer.is(T.TGreaterThan)) expected(p2.lexer, T.TGreaterThan);
        return newExprEJSXElement(
          p2,
          new EJSXElement(jSXTagDataAsExpr(tag.data), properties, fixedOf(children), keyPropI, flags, endTag.range.loc),
          loc2,
        );
      }
      default:
        unexpected(p2.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
    }
  }
}
