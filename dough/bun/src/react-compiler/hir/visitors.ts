"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { invariant } from "../diagnostics/index.ts";
import type { Environment } from "./environment.ts";
import {
  type ArrayElement,
  ArrayElementKind,
  type ArrayPatternElement,
  ArrayPatternElementKind,
  type BasicBlock,
  type BlockId,
  type Case,
  type HirFunction,
  type IdentifierId,
  type Instruction,
  type InstructionValue,
  InstructionValueKind,
  type JsxAttribute,
  JsxAttributeKind,
  JsxTagKind,
  type LValue,
  type LoweredFunction,
  type ManualMemoDependency,
  ManualMemoDependencyRootKind,
  ObjectPropertyKeyKind,
  type ObjectPropertyOrSpread,
  ObjectPropertyOrSpreadKind,
  OfBlockId,
  type Pattern,
  PatternKind,
  type Place,
  type PlaceOrSpread,
  type ScopeId,
  type Terminal,
  TerminalKind,
  arrayElementPlace,
  arrayPatternElementPlace,
  objectPropertyOrSpreadPlace,
  placeOrSpreadPlace,
  placeOrSpreadPlaceMut,
  withAlternateOfTerminal,
  withBlockOfTerminal,
  withConsequentOfTerminal,
  withContinuationOfTerminal,
  withFallthroughOfTerminal,
  withHandlerOfTerminal,
  withHandlerOfTerminal_2,
  withInitOfTerminal,
  withLoopBlockOfTerminal,
  withLvalueOfInstructionValue,
  withTestOfTerminal,
  withUpdateOfTerminal,
} from "./index.ts";

function withFirstOfRest(rests: Rest, value: Lasting<JsxAttribute[]>): Rest {
  switch (rests.kind) {
    case RestKind.Jsx:
      return { kind: RestKind.Jsx, first: value, second: rests.second };
    default:
      unreachable();
  }
}

function withFirstOfRest_2(rests: Rest, value: Lasting<ObjectPropertyOrSpread[]>): Rest {
  switch (rests.kind) {
    case RestKind.Properties:
      return { kind: RestKind.Properties, first: value, second: rests.second };
    default:
      unreachable();
  }
}

function withSecondOfRest(rests: Rest, value: Lasting<Place[]>): Rest {
  switch (rests.kind) {
    case RestKind.Jsx:
      return { kind: RestKind.Jsx, first: rests.first, second: value };
    default:
      unreachable();
  }
}

function withSecondOfRest_2(rest: Rest, value: Pinned<Place> | null): Rest {
  switch (rest.kind) {
    case RestKind.Properties:
      return { kind: RestKind.Properties, first: rest.first, second: value };
    default:
      unreachable();
  }
}

/** Places of an instruction, a pattern or a terminal, in upstream's order. */
export class PlaceIter implements Value {
  constructor(
    readonly first: Inline<Lasting<(Pinned<Place> | null)[]>, 3>,
    public at: usize,
    public rest: Rest,
  ) {}

  static new(first: Lasting<Pinned<Place>[]>, rest: Rest): PlaceIter {
    "use inline";
    const slots: Lasting<(Pinned<Place> | null)[]> = [null, null, null];
    const from = 3 - 0;
    const count = Math.min(3 - from, 0);
    for (let i = 0; i < count; i++) {
      const place = first[i];
      slots[from + i] = place;
    }
    return new PlaceIter(slots.slice(), 3 - 0, rest);
  }

  static new1(first: [Pinned<Place>], rest: Rest): PlaceIter {
    "use inline";
    const slots: Lasting<(Pinned<Place> | null)[]> = [null, null, null];
    const from = 3 - 1;
    const all: Lasting<Pinned<Place>[]> = [first[0]];
    const count = Math.min(3 - from, 1);
    for (let i = 0; i < count; i++) {
      const place = all[i];
      slots[from + i] = place;
    }
    return new PlaceIter(slots.slice(), 3 - 1, rest);
  }

  static new2(first: [Pinned<Place>, Pinned<Place>], rest: Rest): PlaceIter {
    "use inline";
    const slots: Lasting<(Pinned<Place> | null)[]> = [null, null, null];
    const from = 3 - 2;
    const all: Lasting<Pinned<Place>[]> = [first[0], first[1]];
    const count = Math.min(3 - from, 2);
    for (let i = 0; i < count; i++) {
      const place = all[i];
      slots[from + i] = place;
    }
    return new PlaceIter(slots.slice(), 3 - 2, rest);
  }

  static new3(first: [Pinned<Place>, Pinned<Place>, Pinned<Place>], rest: Rest): PlaceIter {
    "use inline";
    const slots: Lasting<(Pinned<Place> | null)[]> = [null, null, null];
    const from = 3 - 3;
    const all: Lasting<Pinned<Place>[]> = [first[0], first[1], first[2]];
    const count = Math.min(3 - from, 3);
    for (let i = 0; i < count; i++) {
      const place = all[i];
      slots[from + i] = place;
    }
    return new PlaceIter(slots.slice(), 3 - 3, rest);
  }

  static ofPattern(first: Lasting<Pinned<Place>[]>, pattern: Pattern): PlaceIter {
    const places = first.slice();
    const rest: Rest =
      pattern.kind === PatternKind.Array
        ? { kind: RestKind.ArrayPattern, value: pattern.value.items.all() }
        : { kind: RestKind.ObjectPattern, value: pattern.value.properties.all() };
    return PlaceIter.new(places, rest);
  }

  static ofPattern1(first: [Pinned<Place>], pattern: Pattern): PlaceIter {
    const rest: Rest =
      pattern.kind === PatternKind.Array
        ? { kind: RestKind.ArrayPattern, value: pattern.value.items.all() }
        : { kind: RestKind.ObjectPattern, value: pattern.value.properties.all() };
    return PlaceIter.new1(first, rest);
  }

  next(this: Pinned<PlaceIter>): Pinned<Place> | null {
    if (this.at < 3) {
      this.at++;
      return this.first[this.at - 1];
    }
    const rest = this.rest;
    switch (rest.kind) {
      case RestKind.None:
        return null;
      case RestKind.Places: {
        let places = rest.value;
        const left = places;
        if (left.length > 0) {
          places = subarray(left, 1);
          this.rest = { kind: RestKind.Places, value: places } as Rest;
        }
        return left.length > 0 ? left[0] : null;
      }
      case RestKind.Arguments: {
        let arguments_ = rest.value;
        const left = arguments_;
        if (left.length > 0) {
          arguments_ = subarray(left, 1);
          this.rest = { kind: RestKind.Arguments, value: arguments_ } as Rest;
        }
        return left.length > 0 ? placeOrSpreadPlace(left[0]) : null;
      }
      case RestKind.Jsx: {
        let attributes = rest.first;
        let children = rest.second;
        const left = attributes;
        if (left.length > 0) {
          attributes = subarray(left, 1);
          this.rest = withFirstOfRest(this.rest, attributes);
        }
        const jsxAttribute = left.length > 0 ? left[0] : null;
        if (jsxAttribute !== null && jsxAttribute.kind === JsxAttributeKind.Attribute) return jsxAttribute.place;
        if (jsxAttribute !== null && jsxAttribute.kind === JsxAttributeKind.SpreadAttribute) return jsxAttribute.argument;
        const left2 = children;
        if (left2.length > 0) {
          children = subarray(left2, 1);
          this.rest = withSecondOfRest(this.rest, children);
        }
        return left2.length > 0 ? left2[0] : null;
      }
      case RestKind.Properties: {
        let properties = rest.first;
        let value = rest.second;
        const value2 = value;
        value = null;
        this.rest = withSecondOfRest_2(this.rest, value);
        if (value2 !== null) return value2;
        const left = properties;
        if (left.length > 0) {
          properties = subarray(left, 1);
          this.rest = withFirstOfRest_2(this.rest, properties);
        }
        if (left.length === 0) return null;
        const x = left[0];
        if (x.kind === ObjectPropertyOrSpreadKind.Property) {
          const property = x.value;
          const key = property.key;
          if (key.kind === ObjectPropertyKeyKind.Computed) {
            const name = key.name;
            value = property.place;
            this.rest = withSecondOfRest_2(this.rest, value);
            return name;
          }
          return property.place;
        }
        return x.value.place;
      }
      case RestKind.Elements: {
        let elements = rest.value;
        let found: Pinned<Place> | null = null;
        for (;;) {
          const left = elements;
          if (left.length === 0) break;
          elements = subarray(left, 1);
          this.rest = { kind: RestKind.Elements, value: elements } as Rest;
          const place2 = arrayElementPlace(left[0]);
          if (place2 !== null) {
            found = place2;
            break;
          }
        }
        return found;
      }
      case RestKind.Dependencies: {
        let dependencies = rest.value;
        let found: Pinned<Place> | null = null;
        for (;;) {
          const left = dependencies;
          if (left.length === 0) break;
          dependencies = subarray(left, 1);
          this.rest = { kind: RestKind.Dependencies, value: dependencies } as Rest;
          const dependency = left[0];
          const root = dependency.root;
          const rootPlace = root.kind === ManualMemoDependencyRootKind.NamedLocal ? root.value : null;
          if (rootPlace !== null) {
            found = rootPlace;
            break;
          }
        }
        return found;
      }
      case RestKind.ArrayPattern: {
        let items = rest.value;
        let found: Pinned<Place> | null = null;
        for (;;) {
          const left = items;
          if (left.length === 0) break;
          items = subarray(left, 1);
          this.rest = { kind: RestKind.ArrayPattern, value: items } as Rest;
          const place2 = arrayPatternElementPlace(left[0]);
          if (place2 !== null) {
            found = place2;
            break;
          }
        }
        return found;
      }
      case RestKind.ObjectPattern: {
        let properties = rest.value;
        const left = properties;
        if (left.length > 0) {
          properties = subarray(left, 1);
          this.rest = { kind: RestKind.ObjectPattern, value: properties } as Rest;
        }
        return left.length > 0 ? objectPropertyOrSpreadPlace(left[0]) : null;
      }
      case RestKind.Cases: {
        let cases = rest.value;
        let found: Pinned<Place> | null = null;
        for (;;) {
          const left = cases;
          if (left.length === 0) break;
          cases = subarray(left, 1);
          this.rest = { kind: RestKind.Cases, value: cases } as Rest;
          const test = left[0].test;
          if (test !== null) {
            found = test;
            break;
          }
        }
        return found;
      }
    }
    unreachable();
  }
}

const enum RestKind {
  None,
  Places,
  Arguments,
  Jsx,
  /** The place of a property whose computed key was yielded last comes first. */
  Properties,
  Elements,
  Dependencies,
  ArrayPattern,
  ObjectPattern,
  Cases,
}
type Rest =
  | { readonly kind: RestKind.None }
  | { readonly kind: RestKind.Places; readonly value: Lasting<Place[]> }
  | { readonly kind: RestKind.Arguments; readonly value: Lasting<PlaceOrSpread[]> }
  | { readonly kind: RestKind.Jsx; readonly first: Lasting<JsxAttribute[]>; readonly second: Lasting<Place[]> }
  | { readonly kind: RestKind.Properties; readonly first: Lasting<ObjectPropertyOrSpread[]>; readonly second: Pinned<Place> | null }
  | { readonly kind: RestKind.Elements; readonly value: Lasting<ArrayElement[]> }
  | { readonly kind: RestKind.Dependencies; readonly value: Lasting<ManualMemoDependency[]> }
  | { readonly kind: RestKind.ArrayPattern; readonly value: Lasting<ArrayPatternElement[]> }
  | { readonly kind: RestKind.ObjectPattern; readonly value: Lasting<ObjectPropertyOrSpread[]> }
  | { readonly kind: RestKind.Cases; readonly value: Lasting<Case[]> };

/**
 * `instr.lvalue`, then the value's lvalues.
 * Equivalent to TS `eachInstructionLValue`.
 */
export function lvalues(instr: Pinned<Instruction>): PlaceIter {
  const x = instr.value;
  let lvalue: Pinned<LValue>;
  let lvalue2: Pinned<Place>;
  arm2: {
    switch (x.kind) {
      case InstructionValueKind.DeclareContext:
        lvalue = x.lvalue;
        break;
      case InstructionValueKind.StoreContext:
        lvalue = x.lvalue;
        break;
      case InstructionValueKind.DeclareLocal:
        lvalue = x.lvalue;
        break;
      case InstructionValueKind.StoreLocal:
        lvalue = x.lvalue;
        break;
      case InstructionValueKind.Destructure: {
        const lvalue = x.lvalue;
        return PlaceIter.ofPattern1([instr.lvalue], lvalue.pattern);
      }
      case InstructionValueKind.PostfixUpdate:
        lvalue2 = x.lvalue;
        break arm2;
      case InstructionValueKind.PrefixUpdate:
        lvalue2 = x.lvalue;
        break arm2;
      default:
        return PlaceIter.new1([instr.lvalue], { kind: RestKind.None });
    }
    return PlaceIter.new2([instr.lvalue, lvalue.place], { kind: RestKind.None });
  }
  return PlaceIter.new2([instr.lvalue, lvalue2], { kind: RestKind.None });
}

/**
 * The lvalues of DeclareLocal/StoreLocal/DeclareContext/StoreContext/Destructure/PostfixUpdate/PrefixUpdate.
 * Equivalent to TS `eachInstructionValueLValue`.
 */
export function valueLvalues(value: InstructionValue): PlaceIter {
  let lvalue: Pinned<LValue>;
  switch (value.kind) {
    case InstructionValueKind.DeclareContext:
      lvalue = value.lvalue;
      break;
    case InstructionValueKind.StoreContext:
      lvalue = value.lvalue;
      break;
    case InstructionValueKind.DeclareLocal:
      lvalue = value.lvalue;
      break;
    case InstructionValueKind.StoreLocal:
      lvalue = value.lvalue;
      break;
    case InstructionValueKind.Destructure: {
      const lvalue = value.lvalue;
      return PlaceIter.ofPattern([], lvalue.pattern);
    }
    case InstructionValueKind.PostfixUpdate:
      return PlaceIter.new1([value.lvalue], { kind: RestKind.None });
    case InstructionValueKind.PrefixUpdate:
      return PlaceIter.new1([value.lvalue], { kind: RestKind.None });
    case InstructionValueKind.LoadLocal:
    case InstructionValueKind.LoadContext:
    case InstructionValueKind.Primitive:
    case InstructionValueKind.JSXText:
    case InstructionValueKind.BinaryExpression:
    case InstructionValueKind.NewExpression:
    case InstructionValueKind.CallExpression:
    case InstructionValueKind.MethodCall:
    case InstructionValueKind.UnaryExpression:
    case InstructionValueKind.TypeCastExpression:
    case InstructionValueKind.JsxExpression:
    case InstructionValueKind.ObjectExpression:
    case InstructionValueKind.ObjectMethod:
    case InstructionValueKind.ArrayExpression:
    case InstructionValueKind.JsxFragment:
    case InstructionValueKind.RegExpLiteral:
    case InstructionValueKind.MetaProperty:
    case InstructionValueKind.PropertyStore:
    case InstructionValueKind.PropertyLoad:
    case InstructionValueKind.PropertyDelete:
    case InstructionValueKind.ComputedStore:
    case InstructionValueKind.ComputedLoad:
    case InstructionValueKind.ComputedDelete:
    case InstructionValueKind.LoadGlobal:
    case InstructionValueKind.StoreGlobal:
    case InstructionValueKind.FunctionExpression:
    case InstructionValueKind.TaggedTemplateExpression:
    case InstructionValueKind.TemplateLiteral:
    case InstructionValueKind.Await:
    case InstructionValueKind.GetIterator:
    case InstructionValueKind.IteratorNext:
    case InstructionValueKind.NextPropertyOf:
    case InstructionValueKind.Debugger:
    case InstructionValueKind.StartMemoize:
    case InstructionValueKind.FinishMemoize:
    case InstructionValueKind.UnsupportedNode:
      // All other variants have no lvalues
      return PlaceIter.new([], { kind: RestKind.None });
  }
  return PlaceIter.new1([lvalue.place], { kind: RestKind.None });
}

/**
 * The operands of a value. Those of a function are what it captures.
 * Equivalent to TS `eachInstructionValueOperand`.
 */
export function operands(value: InstructionValue, functions: Lasting<Pinned<HirFunction>[]>): PlaceIter {
  let callee: Pinned<Place>;
  let args: Pinned<Vec<PlaceOrSpread>>;
  let object: Pinned<Place>;
  let property: Pinned<Place>;
  let loweredFunc: LoweredFunction;
  arm3: {
    arm2: {
      switch (value.kind) {
        case InstructionValueKind.NewExpression: {
          const { callee: callee2, args: args2 } = value;
          callee = callee2;
          args = args2;
          break;
        }
        case InstructionValueKind.CallExpression: {
          const { callee: callee2, args: args2 } = value;
          callee = callee2;
          args = args2;
          break;
        }
        case InstructionValueKind.BinaryExpression:
          return PlaceIter.new2([value.left, value.right], { kind: RestKind.None });
        case InstructionValueKind.MethodCall: {
          const { receiver, property } = value;
          const all = value.args.all();
          return PlaceIter.new2([receiver, property], { kind: RestKind.Arguments, value: all });
        }
        case InstructionValueKind.LoadLocal:
          return PlaceIter.new1([value.place], { kind: RestKind.None });
        case InstructionValueKind.LoadContext:
          return PlaceIter.new1([value.place], { kind: RestKind.None });
        case InstructionValueKind.StoreContext: {
          const { lvalue, value: value2 } = value;
          return PlaceIter.new2([lvalue.place, value2], { kind: RestKind.None });
        }
        case InstructionValueKind.StoreLocal:
          return PlaceIter.new1([value.value], { kind: RestKind.None });
        case InstructionValueKind.StoreGlobal:
          return PlaceIter.new1([value.value], { kind: RestKind.None });
        case InstructionValueKind.Destructure:
          return PlaceIter.new1([value.value], { kind: RestKind.None });
        case InstructionValueKind.UnaryExpression:
          return PlaceIter.new1([value.value], { kind: RestKind.None });
        case InstructionValueKind.TypeCastExpression:
          return PlaceIter.new1([value.value], { kind: RestKind.None });
        case InstructionValueKind.Await:
          return PlaceIter.new1([value.value], { kind: RestKind.None });
        case InstructionValueKind.NextPropertyOf:
          return PlaceIter.new1([value.value], { kind: RestKind.None });
        case InstructionValueKind.PostfixUpdate:
          return PlaceIter.new1([value.value], { kind: RestKind.None });
        case InstructionValueKind.PrefixUpdate:
          return PlaceIter.new1([value.value], { kind: RestKind.None });
        case InstructionValueKind.PropertyLoad:
          return PlaceIter.new1([value.object], { kind: RestKind.None });
        case InstructionValueKind.PropertyDelete:
          return PlaceIter.new1([value.object], { kind: RestKind.None });
        case InstructionValueKind.PropertyStore:
          return PlaceIter.new2([value.object, value.value], { kind: RestKind.None });
        case InstructionValueKind.ComputedLoad: {
          const { object: object2, property: property2 } = value;
          object = object2;
          property = property2;
          break arm2;
        }
        case InstructionValueKind.ComputedDelete: {
          const { object: object2, property: property2 } = value;
          object = object2;
          property = property2;
          break arm2;
        }
        case InstructionValueKind.ComputedStore:
          return PlaceIter.new3([value.object, value.property, value.value], { kind: RestKind.None });
        case InstructionValueKind.JsxExpression: {
          const { tag, props, children } = value;
          const children2: Lasting<Place[]> = children !== null ? children.all() : [];
          const rest: Rest = { kind: RestKind.Jsx, first: props.all(), second: children2 };
          if (tag.kind === JsxTagKind.Place) {
            const place = tag.value;
            return PlaceIter.new1([place], rest);
          }
          return PlaceIter.new([], rest);
        }
        case InstructionValueKind.JsxFragment: {
          const all = value.children.all();
          return PlaceIter.new([], { kind: RestKind.Places, value: all });
        }
        case InstructionValueKind.ObjectExpression: {
          const all = value.properties.all();
          return PlaceIter.new([], { kind: RestKind.Properties, first: all, second: null });
        }
        case InstructionValueKind.ArrayExpression: {
          const all = value.elements.all();
          return PlaceIter.new([], { kind: RestKind.Elements, value: all });
        }
        case InstructionValueKind.ObjectMethod:
          loweredFunc = value.loweredFunc;
          break arm3;
        case InstructionValueKind.FunctionExpression:
          loweredFunc = value.loweredFunc;
          break arm3;
        case InstructionValueKind.TaggedTemplateExpression:
          return PlaceIter.new1([value.tag], { kind: RestKind.None });
        case InstructionValueKind.TemplateLiteral: {
          const all = value.subexprs.all();
          return PlaceIter.new([], { kind: RestKind.Places, value: all });
        }
        case InstructionValueKind.GetIterator:
          return PlaceIter.new1([value.collection], { kind: RestKind.None });
        case InstructionValueKind.IteratorNext:
          return PlaceIter.new2([value.iterator, value.collection], { kind: RestKind.None });
        case InstructionValueKind.StartMemoize: {
          const deps = value.deps;
          const deps2: Lasting<ManualMemoDependency[]> = deps !== null ? deps.all() : [];
          return PlaceIter.new([], { kind: RestKind.Dependencies, value: deps2 });
        }
        case InstructionValueKind.FinishMemoize:
          return PlaceIter.new1([value.decl], { kind: RestKind.None });
        case InstructionValueKind.DeclareContext:
        case InstructionValueKind.DeclareLocal:
        case InstructionValueKind.Debugger:
        case InstructionValueKind.RegExpLiteral:
        case InstructionValueKind.MetaProperty:
        case InstructionValueKind.LoadGlobal:
        case InstructionValueKind.UnsupportedNode:
        case InstructionValueKind.Primitive:
        case InstructionValueKind.JSXText:
          return PlaceIter.new([], { kind: RestKind.None });
      }
      const all = args.all();
      return PlaceIter.new1([callee], { kind: RestKind.Arguments, value: all });
    }
    return PlaceIter.new2([object, property], { kind: RestKind.None });
  }
  const func = functions[loweredFunc.func];
  const all = func.context.all();
  return PlaceIter.new([], { kind: RestKind.Places, value: all });
}

/**
 * The places of array/object patterns.
 * Equivalent to TS `eachPatternOperand`.
 */
export function patternOperands(pattern: Pattern): PlaceIter {
  return PlaceIter.ofPattern([], pattern);
}

/**
 * The places used by a terminal.
 * Equivalent to TS `eachTerminalOperand`.
 */
export function terminalOperands(terminal: Terminal): PlaceIter {
  switch (terminal.kind) {
    case TerminalKind.If:
      return PlaceIter.new1([terminal.test], { kind: RestKind.None });
    case TerminalKind.Branch:
      return PlaceIter.new1([terminal.test], { kind: RestKind.None });
    case TerminalKind.Switch: {
      const test = terminal.test;
      const all = terminal.cases.all();
      return PlaceIter.new1([test], { kind: RestKind.Cases, value: all });
    }
    case TerminalKind.Return:
      return PlaceIter.new1([terminal.value], { kind: RestKind.None });
    case TerminalKind.Throw:
      return PlaceIter.new1([terminal.value], { kind: RestKind.None });
    case TerminalKind.Try:
      if (terminal.handlerBinding !== null) {
        const binding = terminal.handlerBinding;
        return PlaceIter.new1([binding], { kind: RestKind.None });
      }
      return PlaceIter.new([], { kind: RestKind.None });
    case TerminalKind.MaybeThrow:
    case TerminalKind.Sequence:
    case TerminalKind.Label:
    case TerminalKind.Optional:
    case TerminalKind.Ternary:
    case TerminalKind.Logical:
    case TerminalKind.DoWhile:
    case TerminalKind.While:
    case TerminalKind.For:
    case TerminalKind.ForOf:
    case TerminalKind.ForIn:
    case TerminalKind.Goto:
    case TerminalKind.Unreachable:
    case TerminalKind.Unsupported:
    case TerminalKind.Scope:
    case TerminalKind.PrunedScope:
      return PlaceIter.new([], { kind: RestKind.None });
  }
}

/** `operands`, cloned. */
export function eachInstructionValueOperand(value: InstructionValue, env: Pinned<Environment>): Records<Place> {
  const iterator = pinned(operands(value, env.functions.all()));
  const all = pinned(new Records<Place>(256));
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next.clone());
  return all.moved();
}

/**
 * Returns true if the pattern contains a spread element.
 * Equivalent to TS `doesPatternContainSpreadElement`.
 */
export function doesPatternContainSpreadElement(pattern: Pattern): boolean {
  if (pattern.kind === PatternKind.Array) {
    const arr = pattern.value;
    for (const item of arr.items.all()) if (item.kind === ArrayPatternElementKind.Spread) return true;
  } else {
    const obj = pattern.value;
    for (const property of obj.properties.all()) if (property.kind === ObjectPropertyOrSpreadKind.Spread) return true;
  }
  return false;
}

/**
 * Yields successor block IDs (NOT fallthroughs, this is intentional).
 * Equivalent to TS `eachTerminalSuccessor`.
 */
export function eachTerminalSuccessor(terminal: Terminal): Vec<BlockId> {
  const result = pinned(new Vec<u32>(64));
  switch (terminal.kind) {
    case TerminalKind.Goto:
      result.push(terminal.block);
      break;
    case TerminalKind.If: {
      const { consequent, alternate } = terminal;
      result.push(consequent);
      result.push(alternate);
      break;
    }
    case TerminalKind.Branch: {
      const { consequent, alternate } = terminal;
      result.push(consequent);
      result.push(alternate);
      break;
    }
    case TerminalKind.Switch:
      for (const case2 of terminal.cases.all()) result.push(case2.block);
      break;
    case TerminalKind.Optional:
      result.push(terminal.test);
      break;
    case TerminalKind.Ternary:
      result.push(terminal.test);
      break;
    case TerminalKind.Logical:
      result.push(terminal.test);
      break;
    case TerminalKind.Return:
    case TerminalKind.Throw:
      break;
    case TerminalKind.DoWhile:
      result.push(terminal.loopBlock);
      break;
    case TerminalKind.While:
      result.push(terminal.test);
      break;
    case TerminalKind.For:
      result.push(terminal.init);
      break;
    case TerminalKind.ForOf:
      result.push(terminal.init);
      break;
    case TerminalKind.ForIn:
      result.push(terminal.init);
      break;
    case TerminalKind.Label:
      result.push(terminal.block);
      break;
    case TerminalKind.Sequence:
      result.push(terminal.block);
      break;
    case TerminalKind.MaybeThrow: {
      const { continuation, handler } = terminal;
      result.push(continuation);
      if (handler !== null) result.push(handler);
      break;
    }
    case TerminalKind.Try:
      result.push(terminal.block);
      break;
    case TerminalKind.Scope:
      result.push(terminal.block);
      break;
    case TerminalKind.PrunedScope:
      result.push(terminal.block);
      break;
    case TerminalKind.Unreachable:
    case TerminalKind.Unsupported:
      break;
  }
  return result.moved();
}

/**
 * Maps pattern operands in place.
 * Equivalent to TS `mapPatternOperands`.
 */
export function mapPatternOperands(pattern: Ref<Pattern>, f: (a: Pinned<Place>) => Pinned<Place>): void {
  const x = pattern.value;
  if (x.kind === PatternKind.Array) {
    const arr = x.value;
    const all = arr.items.all();
    const vec = pinned(new Vec<ArrayPatternElement>());
    vec.reserve(all.length);
    for (const item of all) {
      let arrayPatternElement: ArrayPatternElement;
      switch (item.kind) {
        case ArrayPatternElementKind.Place: {
          const place = item.value;
          arrayPatternElement = { kind: ArrayPatternElementKind.Place, value: f(pinned(place.clone())) };
          break;
        }
        case ArrayPatternElementKind.Spread: {
          const spread = item.value;
          const spread2 = pinned(spread.clone());
          spread2.place.become(f(pinned(spread2.place.clone())));
          arrayPatternElement = { kind: ArrayPatternElementKind.Spread, value: spread2 };
          break;
        }
        case ArrayPatternElementKind.Hole:
          arrayPatternElement = { kind: ArrayPatternElementKind.Hole };
          break;
      }
      vec.push(arrayPatternElement);
    }
    arr.items.become(vec);
    return;
  }
  const obj = x.value;
  const all = obj.properties.all();
  for (let i = 0; i < all.length; i++) {
    const item = all[i];
    if (item.kind === ObjectPropertyOrSpreadKind.Property) {
      const prop = item.value;
      prop.place.become(f(pinned(prop.place.clone())));
    } else {
      const spread = item.value;
      spread.place.become(f(pinned(spread.place.clone())));
    }
  }
}

/**
 * Maps a terminal node's block assignments in place.
 * Equivalent to TS `mapTerminalSuccessors` — but mutates in place instead of returning a new terminal.
 */
export function mapTerminalSuccessors(terminal: Ref<Terminal>, f: (a: BlockId) => BlockId): void {
  const x = terminal.value;
  switch (x.kind) {
    case TerminalKind.Goto: {
      let block: u32 = x.block;
      block = f(block);
      terminal.value = withBlockOfTerminal(terminal.value, block);
      return;
    }
    case TerminalKind.If: {
      let consequent: u32 = x.consequent;
      let alternate: u32 = x.alternate;
      let fallthrough: u32 = x.fallthrough;
      consequent = f(consequent);
      terminal.value = withConsequentOfTerminal(terminal.value, consequent);
      alternate = f(alternate);
      terminal.value = withAlternateOfTerminal(terminal.value, alternate);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Branch: {
      let consequent: u32 = x.consequent;
      let alternate: u32 = x.alternate;
      let fallthrough: u32 = x.fallthrough;
      consequent = f(consequent);
      terminal.value = withConsequentOfTerminal(terminal.value, consequent);
      alternate = f(alternate);
      terminal.value = withAlternateOfTerminal(terminal.value, alternate);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Switch: {
      const cases = x.cases;
      let fallthrough: u32 = x.fallthrough;
      for (const case2 of cases.all()) case2.block = f(case2.block);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Logical: {
      let test: u32 = x.test;
      let fallthrough: u32 = x.fallthrough;
      test = f(test);
      terminal.value = withTestOfTerminal(terminal.value, test);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Ternary: {
      let test: u32 = x.test;
      let fallthrough: u32 = x.fallthrough;
      test = f(test);
      terminal.value = withTestOfTerminal(terminal.value, test);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Optional: {
      let test: u32 = x.test;
      let fallthrough: u32 = x.fallthrough;
      test = f(test);
      terminal.value = withTestOfTerminal(terminal.value, test);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Return:
    case TerminalKind.Throw:
      return;
    case TerminalKind.DoWhile: {
      let loopBlock: u32 = x.loopBlock;
      let test: u32 = x.test;
      let fallthrough: u32 = x.fallthrough;
      loopBlock = f(loopBlock);
      terminal.value = withLoopBlockOfTerminal(terminal.value, loopBlock);
      test = f(test);
      terminal.value = withTestOfTerminal(terminal.value, test);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.While: {
      let test: u32 = x.test;
      let loopBlock: u32 = x.loopBlock;
      let fallthrough: u32 = x.fallthrough;
      test = f(test);
      terminal.value = withTestOfTerminal(terminal.value, test);
      loopBlock = f(loopBlock);
      terminal.value = withLoopBlockOfTerminal(terminal.value, loopBlock);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.For: {
      let init: u32 = x.init;
      let test: u32 = x.test;
      let update: u32 | null = x.update;
      let loopBlock: u32 = x.loopBlock;
      let fallthrough: u32 = x.fallthrough;
      init = f(init);
      terminal.value = withInitOfTerminal(terminal.value, init);
      test = f(test);
      terminal.value = withTestOfTerminal(terminal.value, test);
      const update2 = update;
      if (update2 !== null) {
        update = f(update!);
        terminal.value = withUpdateOfTerminal(terminal.value, update);
      }
      loopBlock = f(loopBlock);
      terminal.value = withLoopBlockOfTerminal(terminal.value, loopBlock);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.ForOf: {
      let init: u32 = x.init;
      let test: u32 = x.test;
      let loopBlock: u32 = x.loopBlock;
      let fallthrough: u32 = x.fallthrough;
      init = f(init);
      terminal.value = withInitOfTerminal(terminal.value, init);
      test = f(test);
      terminal.value = withTestOfTerminal(terminal.value, test);
      loopBlock = f(loopBlock);
      terminal.value = withLoopBlockOfTerminal(terminal.value, loopBlock);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.ForIn: {
      let init: u32 = x.init;
      let loopBlock: u32 = x.loopBlock;
      let fallthrough: u32 = x.fallthrough;
      init = f(init);
      terminal.value = withInitOfTerminal(terminal.value, init);
      loopBlock = f(loopBlock);
      terminal.value = withLoopBlockOfTerminal(terminal.value, loopBlock);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Label: {
      let block: u32 = x.block;
      let fallthrough: u32 = x.fallthrough;
      block = f(block);
      terminal.value = withBlockOfTerminal(terminal.value, block);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Sequence: {
      let block: u32 = x.block;
      let fallthrough: u32 = x.fallthrough;
      block = f(block);
      terminal.value = withBlockOfTerminal(terminal.value, block);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.MaybeThrow: {
      let continuation: u32 = x.continuation;
      let handler: u32 | null = x.handler;
      continuation = f(continuation);
      terminal.value = withContinuationOfTerminal(terminal.value, continuation);
      const handler2 = handler;
      if (handler2 !== null) {
        handler = f(handler!);
        terminal.value = withHandlerOfTerminal(terminal.value, handler);
        return;
      }
      return;
    }
    case TerminalKind.Try: {
      let block: u32 = x.block;
      let handler: u32 = x.handler;
      let fallthrough: u32 = x.fallthrough;
      block = f(block);
      terminal.value = withBlockOfTerminal(terminal.value, block);
      handler = f(handler);
      terminal.value = withHandlerOfTerminal_2(terminal.value, handler);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Scope: {
      let block: u32 = x.block;
      let fallthrough: u32 = x.fallthrough;
      block = f(block);
      terminal.value = withBlockOfTerminal(terminal.value, block);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.PrunedScope: {
      let block: u32 = x.block;
      let fallthrough: u32 = x.fallthrough;
      block = f(block);
      terminal.value = withBlockOfTerminal(terminal.value, block);
      fallthrough = f(fallthrough);
      terminal.value = withFallthroughOfTerminal(terminal.value, fallthrough);
      return;
    }
    case TerminalKind.Unreachable:
    case TerminalKind.Unsupported:
      return;
  }
}

/**
 * Yields ALL block IDs referenced by a terminal (successors + fallthroughs + internal blocks).
 * Unlike `eachTerminalSuccessor` which yields only standard control flow successors,
 * this function yields every block ID that `mapTerminalSuccessors` would visit.
 */
export function eachTerminalAllSuccessors(terminal: Terminal): Vec<BlockId> {
  "use inline";
  const result = pinned(new Vec<u32>(64));
  forEachTerminalAllSuccessor(terminal, block => {
    result.push(block);
  });
  return result.moved();
}

export function forEachTerminalAllSuccessor(terminal: Terminal, f: (a: BlockId) => void): void {
  let test: BlockId;
  let fallthrough: BlockId;
  let block: BlockId;
  let fallthrough2: BlockId;
  let block2: BlockId;
  let fallthrough3: BlockId;
  arm3: {
    arm2: {
      switch (terminal.kind) {
        case TerminalKind.Goto:
          f(terminal.block);
          return;
        case TerminalKind.If: {
          const { consequent, alternate, fallthrough } = terminal;
          f(consequent);
          f(alternate);
          f(fallthrough);
          return;
        }
        case TerminalKind.Branch: {
          const { consequent, alternate, fallthrough } = terminal;
          f(consequent);
          f(alternate);
          f(fallthrough);
          return;
        }
        case TerminalKind.Switch: {
          const { cases, fallthrough } = terminal;
          for (const case2 of cases.all()) f(case2.block);
          f(fallthrough);
          return;
        }
        case TerminalKind.Logical: {
          const { test: test2, fallthrough: fallthrough2 } = terminal;
          test = test2;
          fallthrough = fallthrough2;
          break;
        }
        case TerminalKind.Ternary: {
          const { test: test2, fallthrough: fallthrough2 } = terminal;
          test = test2;
          fallthrough = fallthrough2;
          break;
        }
        case TerminalKind.Optional: {
          const { test: test2, fallthrough: fallthrough2 } = terminal;
          test = test2;
          fallthrough = fallthrough2;
          break;
        }
        case TerminalKind.Return:
        case TerminalKind.Throw:
          return;
        case TerminalKind.DoWhile: {
          const { loopBlock, test, fallthrough } = terminal;
          f(loopBlock);
          f(test);
          f(fallthrough);
          return;
        }
        case TerminalKind.While: {
          const { test, loopBlock, fallthrough } = terminal;
          f(test);
          f(loopBlock);
          f(fallthrough);
          return;
        }
        case TerminalKind.For: {
          const { init, test, update, loopBlock, fallthrough } = terminal;
          f(init);
          f(test);
          if (update !== null) f(update);
          f(loopBlock);
          f(fallthrough);
          return;
        }
        case TerminalKind.ForOf: {
          const { init, test, loopBlock, fallthrough } = terminal;
          f(init);
          f(test);
          f(loopBlock);
          f(fallthrough);
          return;
        }
        case TerminalKind.ForIn: {
          const { init, loopBlock, fallthrough } = terminal;
          f(init);
          f(loopBlock);
          f(fallthrough);
          return;
        }
        case TerminalKind.Label: {
          const { block: block2, fallthrough } = terminal;
          block = block2;
          fallthrough2 = fallthrough;
          break arm2;
        }
        case TerminalKind.Sequence: {
          const { block: block2, fallthrough } = terminal;
          block = block2;
          fallthrough2 = fallthrough;
          break arm2;
        }
        case TerminalKind.MaybeThrow: {
          const { continuation, handler } = terminal;
          f(continuation);
          if (handler !== null) {
            f(handler);
            return;
          }
          return;
        }
        case TerminalKind.Try: {
          const { block, handler, fallthrough } = terminal;
          f(block);
          f(handler);
          f(fallthrough);
          return;
        }
        case TerminalKind.Scope: {
          const { block, fallthrough } = terminal;
          block2 = block;
          fallthrough3 = fallthrough;
          break arm3;
        }
        case TerminalKind.PrunedScope: {
          const { block, fallthrough } = terminal;
          block2 = block;
          fallthrough3 = fallthrough;
          break arm3;
        }
        case TerminalKind.Unreachable:
        case TerminalKind.Unsupported:
          return;
      }
      f(test);
      f(fallthrough);
      return;
    }
    f(block);
    f(fallthrough2);
    return;
  }
  f(block2);
  f(fallthrough3);
}

/**
 * Returns the fallthrough block ID for terminals that have one.
 * Equivalent to TS `terminalFallthrough`.
 */
export function terminalFallthrough(terminal: Terminal): BlockId | null {
  switch (terminal.kind) {
    case TerminalKind.MaybeThrow:
    case TerminalKind.Goto:
    case TerminalKind.Return:
    case TerminalKind.Throw:
    case TerminalKind.Unreachable:
    case TerminalKind.Unsupported:
      // These terminals do NOT have a fallthrough
      return null;
    case TerminalKind.Branch:
      // These terminals DO have a fallthrough
      return terminal.fallthrough;
    case TerminalKind.Try:
      return terminal.fallthrough;
    case TerminalKind.DoWhile:
      return terminal.fallthrough;
    case TerminalKind.ForOf:
      return terminal.fallthrough;
    case TerminalKind.ForIn:
      return terminal.fallthrough;
    case TerminalKind.For:
      return terminal.fallthrough;
    case TerminalKind.If:
      return terminal.fallthrough;
    case TerminalKind.Label:
      return terminal.fallthrough;
    case TerminalKind.Logical:
      return terminal.fallthrough;
    case TerminalKind.Optional:
      return terminal.fallthrough;
    case TerminalKind.Sequence:
      return terminal.fallthrough;
    case TerminalKind.Switch:
      return terminal.fallthrough;
    case TerminalKind.Ternary:
      return terminal.fallthrough;
    case TerminalKind.While:
      return terminal.fallthrough;
    case TerminalKind.Scope:
      return terminal.fallthrough;
    case TerminalKind.PrunedScope:
      return terminal.fallthrough;
  }
}

/** Block info entry for ScopeBlockTraversal. */
export const enum ScopeBlockInfoKind {
  Begin,
  End,
}
export type ScopeBlockInfo =
  | { readonly kind: ScopeBlockInfoKind.Begin; readonly scope: ScopeId; readonly pruned: boolean }
  | { readonly kind: ScopeBlockInfoKind.End; readonly scope: ScopeId; readonly pruned: boolean };

/**
 * Helper struct for traversing scope blocks in HIR-form.
 * Equivalent to TS `ScopeBlockTraversal` class.
 */
export class ScopeBlockTraversal implements Value {
  constructor(
    /** Live stack of active scopes */
    readonly activeScopes: Inline<Pinned<Vec<ScopeId>>>,
    /** Map from block ID to scope block info */
    readonly blockInfos: Inline<Pinned<HashMap<BlockId, ScopeBlockInfo, typeof OfBlockId>>>,
  ) {}

  static new(): ScopeBlockTraversal {
    "use inline";
    return new ScopeBlockTraversal(new Vec<u32>(), HashMap.default2(OfBlockId));
  }

  /**
   * Record scope information for a block's terminal.
   * Equivalent to TS `recordScopes`.
   */
  recordScopes(this: Pinned<ScopeBlockTraversal>, block: Pinned<BasicBlock>): void {
    const blockInfo = this.blockInfos.lookUp(block.id);
    if (blockInfo !== undefined) {
      if (blockInfo.kind === ScopeBlockInfoKind.Begin) {
        const scope = blockInfo.scope;
        this.activeScopes.push(scope);
      } else {
        const scope = blockInfo.scope;
        const top = this.activeScopes.length > 0 ? this.activeScopes.room[this.activeScopes.length - 1] : null;
        invariant(top === scope, "Expected traversed block fallthrough to match top-most active scope");
        if (this.activeScopes.length > 0) this.activeScopes.pop();
      }
    }
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Scope) {
      const { block: scopeBlock, fallthrough, scope } = terminal;
      let holds: boolean = !this.blockInfos.has(scopeBlock);
      if (holds) {
        holds = !this.blockInfos.has(fallthrough);
      }
      invariant(holds, "Expected unique scope blocks and fallthroughs");
      this.blockInfos.insert(scopeBlock, { kind: ScopeBlockInfoKind.Begin, scope, pruned: false });
      this.blockInfos.insert(fallthrough, { kind: ScopeBlockInfoKind.End, scope, pruned: false });
    } else if (terminal.kind === TerminalKind.PrunedScope) {
      const { block: scopeBlock, fallthrough, scope } = terminal;
      let holds: boolean = !this.blockInfos.has(scopeBlock);
      if (holds) {
        holds = !this.blockInfos.has(fallthrough);
      }
      invariant(holds, "Expected unique scope blocks and fallthroughs");
      this.blockInfos.insert(scopeBlock, { kind: ScopeBlockInfoKind.Begin, scope, pruned: true });
      this.blockInfos.insert(fallthrough, { kind: ScopeBlockInfoKind.End, scope, pruned: true });
    }
  }

  /**
   * Returns true if the given scope is currently 'active', i.e. if the scope start
   * block but not the scope fallthrough has been recorded.
   */
  isScopeActive(this: Pinned<ScopeBlockTraversal>, scopeId: ScopeId): boolean {
    return this.activeScopes.all().includes(scopeId);
  }

  /** The current, innermost active scope. */
  currentScope(this: Pinned<ScopeBlockTraversal>): ScopeId | null {
    "use inline";
    return this.activeScopes.length > 0 ? this.activeScopes.room[this.activeScopes.length - 1] : null;
  }
}

/** Collect all operand IdentifierIds from an instruction value. */
export function eachInstructionValueOperandIds(value: InstructionValue, env: Pinned<Environment>): Vec<IdentifierId> {
  const iterator = pinned(operands(value, env.functions.all()));
  const all = pinned(new Vec<u32>(64));
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next.identifier);
  return all.moved();
}

/**
 * In-place mutation of all operand places in an InstructionValue.
 * Does NOT handle FunctionExpression/ObjectMethod context — callers handle those separately.
 */
export function forEachInstructionValueOperandMut(value: Ref<InstructionValue>, f: (a: Pinned<Place>) => void): void {
  const x = value.value;
  let object: Pinned<Place>;
  let object2: Pinned<Place>;
  let property: Pinned<Place>;
  let place: Pinned<Place>;
  let callee: Pinned<Place>;
  let args: Pinned<Vec<PlaceOrSpread>>;
  let val: Pinned<Place>;
  arm5: {
    arm4: {
      arm3: {
        arm2: {
          switch (x.kind) {
            case InstructionValueKind.BinaryExpression: {
              const { left, right } = x;
              f(left);
              f(right);
              return;
            }
            case InstructionValueKind.PropertyLoad:
              object = x.object;
              break;
            case InstructionValueKind.PropertyDelete:
              object = x.object;
              break;
            case InstructionValueKind.PropertyStore: {
              const { object: object2, value: val } = x;
              f(object2);
              f(val);
              return;
            }
            case InstructionValueKind.ComputedLoad: {
              const { object: object3, property: property2 } = x;
              object2 = object3;
              property = property2;
              break arm2;
            }
            case InstructionValueKind.ComputedDelete: {
              const { object: object3, property: property2 } = x;
              object2 = object3;
              property = property2;
              break arm2;
            }
            case InstructionValueKind.ComputedStore: {
              const { object: object2, property, value: val } = x;
              f(object2);
              f(property);
              f(val);
              return;
            }
            case InstructionValueKind.DeclareContext:
            case InstructionValueKind.DeclareLocal:
              return;
            case InstructionValueKind.LoadLocal:
              place = x.place;
              break arm3;
            case InstructionValueKind.LoadContext:
              place = x.place;
              break arm3;
            case InstructionValueKind.StoreLocal: {
              const val = x.value;
              f(val);
              return;
            }
            case InstructionValueKind.StoreContext: {
              const { lvalue, value: val } = x;
              f(lvalue.place);
              f(val);
              return;
            }
            case InstructionValueKind.StoreGlobal: {
              const val = x.value;
              f(val);
              return;
            }
            case InstructionValueKind.Destructure: {
              const val = x.value;
              f(val);
              return;
            }
            case InstructionValueKind.NewExpression: {
              const { callee: callee2, args: args2 } = x;
              callee = callee2;
              args = args2;
              break arm4;
            }
            case InstructionValueKind.CallExpression: {
              const { callee: callee2, args: args2 } = x;
              callee = callee2;
              args = args2;
              break arm4;
            }
            case InstructionValueKind.MethodCall: {
              const { receiver, property, args } = x;
              f(receiver);
              f(property);
              forEachCallArgumentMut(args.all(), f);
              return;
            }
            case InstructionValueKind.UnaryExpression: {
              const val = x.value;
              f(val);
              return;
            }
            case InstructionValueKind.JsxExpression: {
              const tag = x.tag;
              const props = x.props;
              const children = x.children;
              if (tag.kind === JsxTagKind.Place) {
                const place = tag.value;
                f(place);
              }
              const all = props.all();
              for (let i = 0; i < all.length; i++) {
                const item = all[i];
                if (item.kind === JsxAttributeKind.Attribute) f(item.place);
                else f(item.argument);
              }
              if (children !== null) {
                for (const item of children.all()) f(item);
                return;
              }
              return;
            }
            case InstructionValueKind.ObjectExpression: {
              const all = x.properties.all();
              for (let i = 0; i < all.length; i++) {
                const x = all[i];
                if (x.kind === ObjectPropertyOrSpreadKind.Property) {
                  const prop = x.value;
                  const key = prop.key;
                  if (key.kind === ObjectPropertyKeyKind.Computed) f(key.name);
                  f(prop.place);
                } else {
                  const spread = x.value;
                  f(spread.place);
                }
              }
              return;
            }
            case InstructionValueKind.ArrayExpression: {
              const all = x.elements.all();
              for (let i = 0; i < all.length; i++) {
                const x = all[i];
                switch (x.kind) {
                  case ArrayElementKind.Place:
                    f(x.value);
                    break;
                  case ArrayElementKind.Spread:
                    f(x.value.place);
                    break;
                  case ArrayElementKind.Hole:
                    break;
                }
              }
              return;
            }
            case InstructionValueKind.JsxFragment:
              for (const item of x.children.all()) f(item);
              // Context places require env access — callers handle separately.
              return;
            case InstructionValueKind.FunctionExpression:
            case InstructionValueKind.ObjectMethod:
              return;
            case InstructionValueKind.TaggedTemplateExpression:
              f(x.tag);
              return;
            case InstructionValueKind.TypeCastExpression: {
              const val = x.value;
              f(val);
              return;
            }
            case InstructionValueKind.TemplateLiteral:
              for (const subexpr of x.subexprs.all()) f(subexpr);
              return;
            case InstructionValueKind.Await: {
              const val = x.value;
              f(val);
              return;
            }
            case InstructionValueKind.GetIterator:
              f(x.collection);
              return;
            case InstructionValueKind.IteratorNext: {
              const { iterator, collection } = x;
              f(iterator);
              f(collection);
              return;
            }
            case InstructionValueKind.NextPropertyOf: {
              const val = x.value;
              f(val);
              return;
            }
            case InstructionValueKind.PostfixUpdate:
              val = x.value;
              break arm5;
            case InstructionValueKind.PrefixUpdate:
              val = x.value;
              break arm5;
            case InstructionValueKind.StartMemoize: {
              const deps = x.deps;
              if (deps !== null) {
                for (const dep of deps.all()) {
                  const root = dep.root;
                  if (root.kind === ManualMemoDependencyRootKind.NamedLocal) f(root.value);
                }
                return;
              }
              return;
            }
            case InstructionValueKind.FinishMemoize:
              f(x.decl);
              return;
            case InstructionValueKind.Debugger:
            case InstructionValueKind.RegExpLiteral:
            case InstructionValueKind.MetaProperty:
            case InstructionValueKind.LoadGlobal:
            case InstructionValueKind.UnsupportedNode:
            case InstructionValueKind.Primitive:
            case InstructionValueKind.JSXText:
              return;
          }
          f(object);
          return;
        }
        f(object2);
        f(property);
        return;
      }
      f(place);
      return;
    }
    f(callee);
    forEachCallArgumentMut(args.all(), f);
    return;
  }
  f(val);
}

/** In-place mutation of call arguments. */
function forEachCallArgumentMut(args: Lasting<PlaceOrSpread[]>, f: (a: Pinned<Place>) => void): void {
  for (let i = 0; i < args.length; i++) {
    const ref = new Ref<PlaceOrSpread>(args[i]);
    const result = placeOrSpreadPlaceMut(ref);
    args[i] = ref.value;
    f(result);
  }
}

/**
 * In-place mutation of an InstructionValue's lvalues (DeclareLocal, StoreLocal, DeclareContext,
 * StoreContext, Destructure, PostfixUpdate, PrefixUpdate). Does NOT include the instruction's
 * top-level lvalue — use `forEachInstructionLvalueMut` for that.
 */
export function forEachInstructionValueLvalueMut(value: Ref<InstructionValue>, f: (a: Pinned<Place>) => void): void {
  const x = value.value;
  let lvalue: Pinned<LValue>;
  let lvalue2: Pinned<Place>;
  arm2: {
    switch (x.kind) {
      case InstructionValueKind.DeclareContext:
        lvalue = x.lvalue;
        break;
      case InstructionValueKind.StoreContext:
        lvalue = x.lvalue;
        break;
      case InstructionValueKind.DeclareLocal:
        lvalue = x.lvalue;
        break;
      case InstructionValueKind.StoreLocal:
        lvalue = x.lvalue;
        break;
      case InstructionValueKind.Destructure: {
        let lvalue = x.lvalue;
        const ref = new Ref<Pattern>(lvalue.pattern);
        forEachPatternOperandMut(ref, f);
        lvalue = lvalue.withPattern(ref.value);
        value.value = withLvalueOfInstructionValue(value.value, lvalue);
        return;
      }
      case InstructionValueKind.PostfixUpdate:
        lvalue2 = x.lvalue;
        break arm2;
      case InstructionValueKind.PrefixUpdate:
        lvalue2 = x.lvalue;
        break arm2;
      default:
        return;
    }
    f(lvalue.place);
    return;
  }
  f(lvalue2);
}

/**
 * In-place mutation of the instruction's lvalue and value's lvalues.
 * Matches the same variants as TS `mapInstructionLValues` (skips DeclareContext/StoreContext).
 */
export function forEachInstructionLvalueMut(instr: Pinned<Instruction>, f: (a: Pinned<Place>) => void): void {
  const x = instr.value;
  matched: {
    let lvalue: Pinned<LValue>;
    let lvalue2: Pinned<Place>;
    arm2: {
      switch (x.kind) {
        case InstructionValueKind.DeclareLocal:
          lvalue = x.lvalue;
          break;
        case InstructionValueKind.StoreLocal:
          lvalue = x.lvalue;
          break;
        case InstructionValueKind.Destructure: {
          let lvalue = x.lvalue;
          const ref = new Ref<Pattern>(lvalue.pattern);
          forEachPatternOperandMut(ref, f);
          lvalue = lvalue.withPattern(ref.value);
          instr.value = withLvalueOfInstructionValue(instr.value, lvalue);
          break matched;
        }
        case InstructionValueKind.PostfixUpdate:
          lvalue2 = x.lvalue;
          break arm2;
        case InstructionValueKind.PrefixUpdate:
          lvalue2 = x.lvalue;
          break arm2;
        default:
          break matched;
      }
      f(lvalue.place);
      break matched;
    }
    f(lvalue2);
  }
  f(instr.lvalue);
}

/** In-place mutation of pattern operands. */
export function forEachPatternOperandMut(pattern: Ref<Pattern>, f: (a: Pinned<Place>) => void): void {
  const x = pattern.value;
  if (x.kind === PatternKind.Array) {
    const arr = x.value;
    const all = arr.items.all();
    for (let i = 0; i < all.length; i++) {
      const item = all[i];
      switch (item.kind) {
        case ArrayPatternElementKind.Place:
          f(item.value);
          break;
        case ArrayPatternElementKind.Spread:
          f(item.value.place);
          break;
        case ArrayPatternElementKind.Hole:
          break;
      }
    }
    return;
  }
  const obj = x.value;
  const all = obj.properties.all();
  for (let i = 0; i < all.length; i++) {
    const x = all[i];
    if (x.kind === ObjectPropertyOrSpreadKind.Property) {
      const prop = x.value;
      f(prop.place);
    } else {
      const spread = x.value;
      f(spread.place);
    }
  }
}

/** In-place mutation of terminal operand places. */
export function forEachTerminalOperandMut(terminal: Ref<Terminal>, f: (a: Pinned<Place>) => void): void {
  const x = terminal.value;
  let test: Pinned<Place>;
  let value: Pinned<Place>;
  arm2: {
    switch (x.kind) {
      case TerminalKind.If:
        test = x.test;
        break;
      case TerminalKind.Branch:
        test = x.test;
        break;
      case TerminalKind.Switch: {
        const { test, cases } = x;
        f(test);
        for (const case2 of cases.all()) {
          const t = case2.test;
          if (t !== null) f(t);
        }
        return;
      }
      case TerminalKind.Return:
        value = x.value;
        break arm2;
      case TerminalKind.Throw:
        value = x.value;
        break arm2;
      case TerminalKind.Try: {
        const handlerBinding = x.handlerBinding;
        if (handlerBinding !== null) {
          f(handlerBinding);
          return;
        }
        return;
      }
      case TerminalKind.MaybeThrow:
      case TerminalKind.Sequence:
      case TerminalKind.Label:
      case TerminalKind.Optional:
      case TerminalKind.Ternary:
      case TerminalKind.Logical:
      case TerminalKind.DoWhile:
      case TerminalKind.While:
      case TerminalKind.For:
      case TerminalKind.ForOf:
      case TerminalKind.ForIn:
      case TerminalKind.Goto:
      case TerminalKind.Unreachable:
      case TerminalKind.Unsupported:
      case TerminalKind.Scope:
      case TerminalKind.PrunedScope:
        return;
    }
    f(test);
    return;
  }
  f(value);
}

// From src/react_compiler/hir/visitors.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
