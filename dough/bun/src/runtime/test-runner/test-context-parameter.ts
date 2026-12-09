"use on demand";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { numberFract, u32OfFloat } from "../../../rust/formatting.ts";
import { callInternal, item } from "../../../rust/script.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { letters } from "dough";
import { BKind, type BObject, type Identifier, type Property as AstBProperty } from "../../ast/b.ts";
import type { Arrow, EFunction, EObject, EString } from "../../ast/e.ts";
import { type Data, DataKind as AstExprDataKind } from "../../ast/expr.ts";
import type { Arg, Class } from "../../ast/g.ts";
import { FlagsFunction, Log, Property as AstProperty, Source } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import type { SExpr } from "../../ast/s.ts";
import { DataKind as AstStmtDataKind, getValueOfData_3 } from "../../ast/stmt.ts";
import { utf8BytesSlice } from "../../bun-core/string/index.ts";
import { ThrownJsParserErrorError } from "../../js-parser/error.ts";
import { Define } from "../../js-parser/index.ts";
import { Options, type ParsedOnly, Parser } from "../../js-parser/parse/parse-entry.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { boolTaken, stringTaken } from "../../model/outside.ts";
import { Pragma } from "../../options-types/jsx.ts";

export function onceCellContextParameterDefault(): ContextParameter | null {
  return null;
}

export const enum ContextParameterKind {
  /** No parameter at that index, or a native function. */
  Absent,
  /** `({ a, b: c, d = 1 }) => {}` gives `a`, `b`, `d`. */
  Properties,
  RestProperty,
  /** Not an object pattern. Holds the name if it's a plain identifier. */
  Other,
  /** A function compiled ahead of time, in a build that holds no function source. */
  TextLeftOut,
}
export type ContextParameter =
  | { readonly kind: ContextParameterKind.Absent }
  | { readonly kind: ContextParameterKind.Properties; readonly value: Pinned<Vec<Bytes>> }
  | { readonly kind: ContextParameterKind.RestProperty }
  | { readonly kind: ContextParameterKind.Other; readonly value: Bytes | null }
  | { readonly kind: ContextParameterKind.TextLeftOut };

export const TEXT_LEFT_OUT: string =
  "fixtures are chosen by the properties that a callback destructures, and this build has no function source to read them from (--no-compile-function-source)";

export function contextParameterOf(function_: JSValue, index: usize): ContextParameter {
  let isArrowFunction: boolean = false;
  const all = callInternal("Bun__JSFunction__sourceFromParameters", [function_.given()]);
  isArrowFunction = boolTaken(item(all, 1));
  const fromParameters = stringTaken(item(all, 0));
  if (fromParameters.isDead()) return contextParameterOfCompiled(function_, index);
  const fromParameters2 = fromParameters.toUtf8();
  // An async generator or async arrow accepts any body, except that `super.x` and `this.#x` need a class.
  // The class wrapper is tried second because class code is strict mode.
  const around: [[Bytes, Bytes], [Bytes, Bytes]] = isArrowFunction
    ? [
        [letters("(async "), letters(")")],
        [letters("(class{m(){(async "), letters(")}})")],
      ]
    : [
        [letters("(async function*"), letters(")")],
        [letters("(class{async*m"), letters("})")],
      ];
  let found: ContextParameter | null = null;
  for (const [before, after] of [around[0], around[1]] as const) {
    const text = pinned(concat(before, utf8BytesSlice(fromParameters2), after));
    const contextParameter = contextParameterParse(text.bytes(), Loader.Js, isArrowFunction, index);
    if (contextParameter !== null) {
      found = contextParameter;
      break;
    }
  }
  return found ?? { kind: ContextParameterKind.Other, value: null };
}

/** The whole function as written, without its types, if `bun test --aot` compiled it. */
function contextParameterOfCompiled(function_: JSValue, index: usize): ContextParameter {
  "use cold";
  let isTextLeftOut: boolean = false;
  const all = callInternal("Bun__JSFunction__compiledSource", [function_.given()]);
  isTextLeftOut = boolTaken(item(all, 1));
  const whole = stringTaken(item(all, 0));
  if (whole.isDead()) {
    if (isTextLeftOut) return { kind: ContextParameterKind.TextLeftOut };
    return { kind: ContextParameterKind.Absent };
  }
  const whole2 = whole.toUtf8();
  // A method parses in an object or a class and nowhere else. `this.#x` needs a class.
  const around: [[Bytes, Bytes, boolean], [Bytes, Bytes, boolean], [Bytes, Bytes, boolean], [Bytes, Bytes, boolean]] = [
    [letters("("), letters(")"), false],
    [letters("({"), letters("})"), false],
    [letters("(class{"), letters("})"), false],
    [letters("(class{m(){("), letters(")}})"), true],
  ];
  let found: ContextParameter | null = null;
  for (const item2 of [around[0], around[1], around[2], around[3]] as const) {
    const text = pinned(concat(item2[0], utf8BytesSlice(whole2), item2[1]));
    const contextParameter = contextParameterParse(text.bytes(), Loader.Jsx, item2[2], index);
    if (contextParameter !== null) {
      found = contextParameter;
      break;
    }
  }
  return found ?? { kind: ContextParameterKind.Other, value: null };
}

function contextParameterParse(text: Bytes, loader: Loader, isArrowFunction: boolean, index: usize): ContextParameter | null {
  const source = pinned(Source.initPathString(letters("function.js"), text));
  const options = pinned(Options.init(Pragma.default(), loader));
  options.features.noMacros = true;
  options.suppressWarningsAboutWeirdCode = true;
  const define = pinned(Define.default());
  const log = Log.init();
  let result: ContextParameter | null;
  try {
    const parser = Parser.init(options, log, source, define);
    result = parser.parseOnly<ContextParameter>((parsed: ParsedOnly): ContextParameter => {
      if (!(parsed.stmts.length === 1 && parsed.stmts[0].data.kind === AstStmtDataKind.SExpr)) return { kind: ContextParameterKind.Absent };
      const only = getValueOfData_3(parsed.stmts[0].data);
      let function_ = storeRefAsPtr<Pinned<SExpr>>(only)!.value.data;
      if (function_.kind === AstExprDataKind.EObject) {
        const object = function_.value;
        const all = storeRefAsPtr<EObject>(object)!.properties;
        if (all.length === 1 && all.room[0].value !== null) {
          const method = all.room[0].value!;
          function_ = method.data;
        }
      }
      const data = function_;
      if (data.kind === AstExprDataKind.EClass) {
        const class_ = data.value;
        const properties2 = storeRefAsPtr<Pinned<Class>>(class_)!.properties;
        if (properties2.length === 1 && properties2[0].value !== null) {
          const method = properties2[0].value!;
          const method2 = method.data;
          let data: Data;
          if (method2.kind === AstExprDataKind.EFunction && isArrowFunction) {
            const stmts = storeRefAsPtr<Pinned<EFunction>>(method2.value)!.func.body.stmts;
            if (stmts.length === 1 && stmts[0].data.kind === AstStmtDataKind.SExpr) {
              const arrow = getValueOfData_3(stmts[0].data);
              data = storeRefAsPtr<Pinned<SExpr>>(arrow)!.value.data;
            } else {
              return { kind: ContextParameterKind.Absent };
            }
          } else {
            data = method2;
          }
          function_ = data;
        }
      }
      let args: Lasting<Pinned<Arg>[]>;
      let hasRestArg: boolean;
      if (function_.kind === AstExprDataKind.EArrow) {
        const arrow = function_.value;
        args = storeRefAsPtr<Pinned<Arrow>>(arrow)!.args;
        hasRestArg = storeRefAsPtr<Pinned<Arrow>>(arrow)!.hasRestArg;
      } else if (function_.kind === AstExprDataKind.EFunction) {
        const function2 = function_.value;
        const all = storeRefAsPtr<Pinned<EFunction>>(function2)!.func.args;
        const function3 = storeRefAsPtr<Pinned<EFunction>>(function2)!;
        args = all;
        hasRestArg = (function3.func.flags & (1 << FlagsFunction.HasRestArg)) !== 0;
      } else {
        return { kind: ContextParameterKind.Absent };
      }
      if (index >= args.length) return { kind: ContextParameterKind.Absent };
      const arg = args[index];
      const argData = arg.binding.data;
      switch (argData.kind) {
        case BKind.BObject: {
          if (hasRestArg && index + 1 === args.length) return { kind: ContextParameterKind.Other, value: null };
          const object = argData.value;
          return contextParameterProperties(storeRefAsPtr<Pinned<BObject>>(object)!.properties);
        }
        case BKind.BIdentifier: {
          const id = argData.value;
          if (!(hasRestArg && index + 1 === args.length)) {
            return { kind: ContextParameterKind.Other, value: kept(parsed.nameOf(storeRefAsPtr<Pinned<Identifier>>(id)!.ref)) };
          }
          break;
        }
      }
      return { kind: ContextParameterKind.Other, value: null };
    });
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    result = null;
  }
  return result;
}

function contextParameterProperties(properties: Lasting<Pinned<AstBProperty>[]>): ContextParameter {
  const names = pinned(roomy<Bytes>(properties.length));
  for (const property of properties) {
    if ((property.flags & (1 << AstProperty.IsSpread)) !== 0) return { kind: ContextParameterKind.RestProperty };
    if ((property.flags & (1 << AstProperty.IsComputed)) !== 0) continue;
    const data = property.key.data;
    if (data.kind === AstExprDataKind.EString) {
      const name = data.value;
      const name2 = storeRefAsPtr<Pinned<EString>>(name)!.string();
      names.push(kept(name2));
    } else if (data.kind === AstExprDataKind.ENumber) {
      const index = data.value;
      if (index >= 0 && index <= (0xffffffff as number) && numberFract(+index) === 0) {
        // `({ 0: first }) => {}`
        const buffer = pinned(Buf.ofText(String(u32OfFloat(index))));
        names.push(buffer.bytes());
      }
    }
  }
  return { kind: ContextParameterKind.Properties, value: names };
}
