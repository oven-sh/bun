"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { popcount32 } from "../../../rust/integers.ts";
import { oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import {
  smallListAppend,
  smallListAt,
  smallListInitCapacity,
  smallListInsert,
  smallListInsertSlice,
  smallListLen,
  smallListSlice,
  smallListSliceMut,
} from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { ownDeepCloneDeepClone } from "../../common/traits.ts";
import { Feature as CssCompatFeature } from "../compat.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { CssTokenKind, type Parser, type ParserOptions } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  easingFunctionDeepClone,
  easingFunctionEql,
  propertyIdDeepClone as genericsPropertyIdDeepClone,
  propertyIdEql,
  smallListDeepClone,
  smallListDeepClone2,
  smallListEql,
} from "../generics.ts";
import { VENDOR_PREFIX_NONE, VENDOR_PREFIX_WEBKIT, type VendorPrefix, vendorPrefixOrNone } from "../index.ts";
import { VENDOR_PREFIX_FIELDS } from "../index-tables.ts";
import { Feature as CssPrefixesFeature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { customPropertyNameAsStr } from "./custom.ts";
import { getWebkitMaskProperty } from "./masking.ts";
import {
  type PropertyId,
  PropertyIdKind,
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyIdEq,
  propertyIdParse,
  propertyIdPrefix,
  propertyIdSetPrefixesForTargets,
  propertyIdToCss,
  propertyIdWithPrefix,
} from "./property-table.ts";
import {
  type EasingFunction,
  EasingFunctionKind,
  easingFunctionIsEase,
  easingFunctionParse,
  easingFunctionToCss,
  equalsEasingFunction,
} from "../values/easing.ts";
import { customIdentEql, customIdentParse, customIdentToCss } from "../values/ident.ts";
import { type Time, TimeKind, equalsTime, timeDeepClone, timeEql, timeIsZero, timeParse, timeToCss } from "../values/time.ts";

/** A value for the [transition](https://www.w3.org/TR/2018/WD-css-transitions-1-20181011/#transition-shorthand-property) property. */
export class Transition implements Value {
  constructor(
    /** The property to transition. */
    readonly property: PropertyId,
    /** The duration of the transition. */
    readonly duration: Time,
    /** The delay before the transition starts. */
    readonly delay: Time,
    /** The easing function for the transition. */
    readonly timingFunction: EasingFunction,
  ) {}

  withProperty(value: PropertyId): Transition {
    "use inline";
    return new Transition(/* property */ value, this.duration, this.delay, this.timingFunction);
  }

  equals(transition: Transition): boolean {
    return (
      propertyIdEq(this.property, transition.property) &&
      equalsTime(this.duration, transition.duration) &&
      equalsTime(this.delay, transition.delay) &&
      equalsEasingFunction(this.timingFunction, transition.timingFunction)
    );
  }

  eql(rhs: Transition): boolean {
    return this.equals(rhs);
  }

  deepClone(): Transition {
    "use inline";
    // All four fields deep-clone via `#[derive(Clone)]` with no
    // arena indirections (any heap-carrying variants of `PropertyId`/
    // `EasingFunction` clone deeply onto the global heap), so Clone is exact.
    return this;
  }

  static parse(parser: Pinned<Parser>): Transition {
    let property: PropertyId | null = null;
    let duration: Time | null = null;
    let delay: Time | null = null;
    let timingFunction: EasingFunction | null = null;
    for (;;) {
      if (duration === null) {
        const result = caught(() => parser.tryParse<Time>(timeParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          duration = result;
          continue;
        }
      }
      if (timingFunction === null) {
        const result = caught(
          () => parser.tryParse<EasingFunction>(easingFunctionParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          timingFunction = result;
          continue;
        }
      }
      if (delay === null) {
        const result = caught(() => parser.tryParse<Time>(timeParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          delay = result;
          continue;
        }
      }
      if (property === null) {
        const result = caught(() => parser.tryParse<PropertyId>(propertyIdParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          property = result;
          continue;
        }
      }
      break;
    }
    return new Transition(
      property ?? { kind: PropertyIdKind.All },
      /* duration */ duration ?? { kind: TimeKind.Seconds, value: Math.fround(0) },
      /* delay */ delay ?? { kind: TimeKind.Seconds, value: Math.fround(0) },
      /* timingFunction */ timingFunction ?? { kind: EasingFunctionKind.Ease },
    );
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = propertyIdToCss(this.property, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!timeIsZero(this.duration) || !timeIsZero(this.delay)) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = timeToCss(this.duration, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    if (!easingFunctionIsEase(this.timingFunction)) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = easingFunctionToCss(this.timingFunction, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    if (!timeIsZero(this.delay)) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = timeToCss(this.delay, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  eqlTransition(other: Transition): boolean {
    return this.eql(other);
  }

  deepCloneDeepClone(): Transition {
    "use inline";
    return this.deepClone();
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

export function viewTransitionNameDeepClone(self: ViewTransitionName): ViewTransitionName {
  "use inline";
  switch (self.kind) {
    case ViewTransitionNameKind.None:
      return { kind: ViewTransitionNameKind.None };
    case ViewTransitionNameKind.Auto:
      return { kind: ViewTransitionNameKind.Auto };
    case ViewTransitionNameKind.MatchElement:
      return { kind: ViewTransitionNameKind.MatchElement };
    case ViewTransitionNameKind.Custom:
      return { kind: ViewTransitionNameKind.Custom, value: self.value };
  }
}

export function viewTransitionNameEql(self: ViewTransitionName, other: ViewTransitionName): boolean {
  if (self.kind === ViewTransitionNameKind.None && other.kind === ViewTransitionNameKind.None) return true;
  if (self.kind === ViewTransitionNameKind.Auto && other.kind === ViewTransitionNameKind.Auto) return true;
  if (self.kind === ViewTransitionNameKind.MatchElement && other.kind === ViewTransitionNameKind.MatchElement) return true;
  if (self.kind === ViewTransitionNameKind.Custom && other.kind === ViewTransitionNameKind.Custom) {
    return customIdentEql(self.value, other.value);
  }
  return false;
}

function viewTransitionNameParse(input: Pinned<Parser>): ViewTransitionName {
  let result: ViewTransitionName | ThrownParseErrorParserError;
  try {
    result = input.tryParse<ViewTransitionName>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("none"))) return { kind: ViewTransitionNameKind.None };
      if (eqIgnoreAsciiCase(id, letters("auto"))) return { kind: ViewTransitionNameKind.Auto };
      if (eqIgnoreAsciiCase(id, letters("match-element"))) return { kind: ViewTransitionNameKind.MatchElement };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  return { kind: ViewTransitionNameKind.Custom, value: customIdentParse(input) };
}

export function viewTransitionNameParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): ViewTransitionName {
  return viewTransitionNameParse(input);
}

export function viewTransitionNameToCss(self: ViewTransitionName, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case ViewTransitionNameKind.None:
      return dest.writeStr(letters("none"));
    case ViewTransitionNameKind.Auto:
      return dest.writeStr(letters("auto"));
    case ViewTransitionNameKind.MatchElement:
      return dest.writeStr(letters("match-element"));
    case ViewTransitionNameKind.Custom: {
      const inner = self.value;
      return customIdentToCss(inner, dest);
    }
  }
}

/**
 * A value for the [view-transition-name](https://drafts.csswg.org/css-view-transitions-1/#view-transition-name-prop) property.
 *
 * Under CSS modules the `<custom-ident>` is scoped with the same hash as the
 * `::view-transition-*(<name>)` pseudo-element selectors, so the two keep
 * matching after renaming.
 */
export const enum ViewTransitionNameKind {
  /** The `none` keyword. */
  None,
  /** The `auto` keyword. */
  Auto,
  /** The `match-element` keyword. */
  MatchElement,
  /** A custom name. */
  Custom,
}
export type ViewTransitionName =
  | { readonly kind: ViewTransitionNameKind.None }
  | { readonly kind: ViewTransitionNameKind.Auto }
  | { readonly kind: ViewTransitionNameKind.MatchElement }
  | { readonly kind: ViewTransitionNameKind.Custom; readonly value: Bytes };

export function viewTransitionGroupDeepClone(self: ViewTransitionGroup): ViewTransitionGroup {
  "use inline";
  switch (self.kind) {
    case ViewTransitionGroupKind.Normal:
      return { kind: ViewTransitionGroupKind.Normal };
    case ViewTransitionGroupKind.Contain:
      return { kind: ViewTransitionGroupKind.Contain };
    case ViewTransitionGroupKind.Nearest:
      return { kind: ViewTransitionGroupKind.Nearest };
    case ViewTransitionGroupKind.Custom:
      return { kind: ViewTransitionGroupKind.Custom, value: self.value };
  }
}

export function viewTransitionGroupEql(self: ViewTransitionGroup, other: ViewTransitionGroup): boolean {
  if (self.kind === ViewTransitionGroupKind.Normal && other.kind === ViewTransitionGroupKind.Normal) return true;
  if (self.kind === ViewTransitionGroupKind.Contain && other.kind === ViewTransitionGroupKind.Contain) return true;
  if (self.kind === ViewTransitionGroupKind.Nearest && other.kind === ViewTransitionGroupKind.Nearest) return true;
  if (self.kind === ViewTransitionGroupKind.Custom && other.kind === ViewTransitionGroupKind.Custom) {
    return customIdentEql(self.value, other.value);
  }
  return false;
}

function viewTransitionGroupParse(input: Pinned<Parser>): ViewTransitionGroup {
  let result: ViewTransitionGroup | ThrownParseErrorParserError;
  try {
    result = input.tryParse<ViewTransitionGroup>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("normal"))) return { kind: ViewTransitionGroupKind.Normal };
      if (eqIgnoreAsciiCase(id, letters("contain"))) return { kind: ViewTransitionGroupKind.Contain };
      if (eqIgnoreAsciiCase(id, letters("nearest"))) return { kind: ViewTransitionGroupKind.Nearest };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  return { kind: ViewTransitionGroupKind.Custom, value: customIdentParse(input) };
}

export function viewTransitionGroupParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): ViewTransitionGroup {
  return viewTransitionGroupParse(input);
}

export function viewTransitionGroupToCss(self: ViewTransitionGroup, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case ViewTransitionGroupKind.Normal:
      return dest.writeStr(letters("normal"));
    case ViewTransitionGroupKind.Contain:
      return dest.writeStr(letters("contain"));
    case ViewTransitionGroupKind.Nearest:
      return dest.writeStr(letters("nearest"));
    case ViewTransitionGroupKind.Custom: {
      const inner = self.value;
      return customIdentToCss(inner, dest);
    }
  }
}

/** A value for the [view-transition-group](https://drafts.csswg.org/css-view-transitions-2/#view-transition-group-prop) property. */
export const enum ViewTransitionGroupKind {
  /** The `normal` keyword. */
  Normal,
  /** The `contain` keyword. */
  Contain,
  /** The `nearest` keyword. */
  Nearest,
  /** A custom group, the `view-transition-name` of an ancestor. */
  Custom,
}
export type ViewTransitionGroup =
  | { readonly kind: ViewTransitionGroupKind.Normal }
  | { readonly kind: ViewTransitionGroupKind.Contain }
  | { readonly kind: ViewTransitionGroupKind.Nearest }
  | { readonly kind: ViewTransitionGroupKind.Custom; readonly value: Bytes };

export class TransitionHandler implements Value {
  constructor(
    public properties: [Pinned<Vec<PropertyId>>, VendorPrefix] | null,
    public durations: [Pinned<Vec<Time>>, VendorPrefix] | null,
    public delays: [Pinned<Vec<Time>>, VendorPrefix] | null,
    public timingFunctions: [Pinned<Vec<EasingFunction>>, VendorPrefix] | null,
    /** `flush` writes `transition` only if the rule did: it also resets `transition-behavior`. */
    public hasShorthand: boolean,
    public hasAny: boolean,
  ) {}

  static default(): TransitionHandler {
    return new TransitionHandler(
      /* properties */ null,
      /* durations */ null,
      /* delays */ null,
      /* timingFunctions */ null,
      /* hasShorthand */ false,
      /* hasAny */ false,
    );
  }

  handleProperty(
    this: Pinned<TransitionHandler>,
    prop: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    // PropertyHandlerContext carries no arena; it is recovered via
    // `dest.bump()` (DeclarationList = bumpalo::Vec).
    switch (prop.kind) {
      case PropertyTablePropertyKind.TransitionProperty: {
        const x = prop.value;
        const properties = this.properties;
        if (properties !== null) {
          const [v, prefixes] = properties;
          if (!smallListEql<Vec<PropertyId>, PropertyId, PropertyId>(x[0], v, propertyIdEql) && (prefixes & x[1]) !== x[1])
            this.flush(dest, context);
        }
        const properties2 = this.properties;
        if (properties2 !== null) {
          const v = properties2[0];
          v.become(smallListDeepClone(x[0], genericsPropertyIdDeepClone));
          this.properties = [this.properties![0], this.properties![1] | x[1]];
          this.properties = [this.properties[0], context.targets.prefixes(this.properties[1], CssPrefixesFeature.TransitionProperty)];
        } else {
          const prefixes = context.targets.prefixes(x[1], CssPrefixesFeature.TransitionProperty);
          const clonedVal = pinned(smallListDeepClone(x[0], genericsPropertyIdDeepClone));
          this.properties = [clonedVal, prefixes];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.TransitionDuration: {
        const x = prop.value;
        const durations = this.durations;
        if (durations !== null) {
          const [v, prefixes] = durations;
          if (!smallListEql<Vec<Time>, Time, Time>(x[0], v, timeEql) && (prefixes & x[1]) !== x[1]) this.flush(dest, context);
        }
        const durations2 = this.durations;
        if (durations2 !== null) {
          const v = durations2[0];
          v.become(smallListDeepClone2(x[0], timeDeepClone));
          this.durations = [this.durations![0], this.durations![1] | x[1]];
          this.durations = [this.durations[0], context.targets.prefixes(this.durations[1], CssPrefixesFeature.TransitionDuration)];
        } else {
          const prefixes = context.targets.prefixes(x[1], CssPrefixesFeature.TransitionDuration);
          const clonedVal = pinned(smallListDeepClone2(x[0], timeDeepClone));
          this.durations = [clonedVal, prefixes];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.TransitionDelay: {
        const x = prop.value;
        const delays = this.delays;
        if (delays !== null) {
          const [v, prefixes] = delays;
          if (!smallListEql<Vec<Time>, Time, Time>(x[0], v, timeEql) && (prefixes & x[1]) !== x[1]) this.flush(dest, context);
        }
        const delays2 = this.delays;
        if (delays2 !== null) {
          const v = delays2[0];
          v.become(smallListDeepClone2(x[0], timeDeepClone));
          this.delays = [this.delays![0], this.delays![1] | x[1]];
          this.delays = [this.delays[0], context.targets.prefixes(this.delays[1], CssPrefixesFeature.TransitionDelay)];
        } else {
          const prefixes = context.targets.prefixes(x[1], CssPrefixesFeature.TransitionDelay);
          const clonedVal = pinned(smallListDeepClone2(x[0], timeDeepClone));
          this.delays = [clonedVal, prefixes];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.TransitionTimingFunction: {
        const x = prop.value;
        const timingFunctions = this.timingFunctions;
        if (timingFunctions !== null) {
          const [v, prefixes] = timingFunctions;
          if (!smallListEql<Vec<EasingFunction>, EasingFunction, EasingFunction>(x[0], v, easingFunctionEql) && (prefixes & x[1]) !== x[1])
            this.flush(dest, context);
        }
        const timingFunctions2 = this.timingFunctions;
        if (timingFunctions2 !== null) {
          const v = timingFunctions2[0];
          v.become(smallListDeepClone(x[0], easingFunctionDeepClone));
          this.timingFunctions = [this.timingFunctions![0], this.timingFunctions![1] | x[1]];
          this.timingFunctions = [
            this.timingFunctions[0],
            context.targets.prefixes(this.timingFunctions[1], CssPrefixesFeature.TransitionTimingFunction),
          ];
        } else {
          const prefixes = context.targets.prefixes(x[1], CssPrefixesFeature.TransitionTimingFunction);
          const clonedVal = pinned(smallListDeepClone(x[0], easingFunctionDeepClone));
          this.timingFunctions = [clonedVal, prefixes];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.Transition: {
        const [val, vp] = prop.value;
        const properties = pinned(smallListInitCapacity<PropertyId>(smallListLen(val)));
        const durations = pinned(smallListInitCapacity<Time>(smallListLen(val)));
        const delays = pinned(smallListInitCapacity<Time>(smallListLen(val)));
        const timingFunctions = pinned(smallListInitCapacity<EasingFunction>(smallListLen(val)));
        for (const item of smallListSlice<Vec<Transition>, Transition>(val)) {
          smallListAppend(properties, item.property);
        }
        const properties2 = this.properties;
        if (properties2 !== null) {
          const [v, prefixes] = properties2;
          if (!smallListEql<Vec<PropertyId>, PropertyId, PropertyId>(properties, v, propertyIdEql) && (prefixes & vp) !== vp)
            this.flush(dest, context);
        }
        for (const item of smallListSlice<Vec<Transition>, Transition>(val)) smallListAppend(durations, timeDeepClone(item.duration));
        const durations2 = this.durations;
        if (durations2 !== null) {
          const [v, prefixes] = durations2;
          if (!smallListEql<Vec<Time>, Time, Time>(durations, v, timeEql) && (prefixes & vp) !== vp) this.flush(dest, context);
        }
        for (const item of smallListSlice<Vec<Transition>, Transition>(val)) smallListAppend(delays, timeDeepClone(item.delay));
        const delays2 = this.delays;
        if (delays2 !== null) {
          const [v, prefixes] = delays2;
          if (!smallListEql<Vec<Time>, Time, Time>(delays, v, timeEql) && (prefixes & vp) !== vp) this.flush(dest, context);
        }
        for (const item of smallListSlice<Vec<Transition>, Transition>(val)) {
          smallListAppend(timingFunctions, item.timingFunction);
        }
        const timingFunctions2 = this.timingFunctions;
        if (timingFunctions2 !== null) {
          const [v, prefixes] = timingFunctions2;
          if (
            !smallListEql<Vec<EasingFunction>, EasingFunction, EasingFunction>(timingFunctions, v, easingFunctionEql) &&
            (prefixes & vp) !== vp
          )
            this.flush(dest, context);
        }
        const properties3 = this.properties;
        if (properties3 !== null) {
          const [v, prefixes] = properties3;
          if (!smallListEql<Vec<PropertyId>, PropertyId, PropertyId>(properties, v, propertyIdEql) && (prefixes & vp) !== vp)
            this.flush(dest, context);
        }
        const properties4 = this.properties;
        if (properties4 !== null) {
          const v = properties4[0];
          v.become(smallListDeepClone(properties, genericsPropertyIdDeepClone));
          this.properties = [this.properties![0], this.properties![1] | vp];
          this.properties = [this.properties[0], context.targets.prefixes(this.properties[1], CssPrefixesFeature.TransitionProperty)];
        } else {
          const prefixes = context.targets.prefixes(vp, CssPrefixesFeature.TransitionProperty);
          const clonedVal = pinned(smallListDeepClone(properties, genericsPropertyIdDeepClone));
          this.properties = [clonedVal, prefixes];
          this.hasAny = true;
        }
        const durations3 = this.durations;
        if (durations3 !== null) {
          const [v, prefixes] = durations3;
          if (!smallListEql<Vec<Time>, Time, Time>(durations, v, timeEql) && (prefixes & vp) !== vp) this.flush(dest, context);
        }
        const durations4 = this.durations;
        if (durations4 !== null) {
          const v = durations4[0];
          v.become(smallListDeepClone2(durations, timeDeepClone));
          this.durations = [this.durations![0], this.durations![1] | vp];
          this.durations = [this.durations[0], context.targets.prefixes(this.durations[1], CssPrefixesFeature.TransitionDuration)];
        } else {
          const prefixes = context.targets.prefixes(vp, CssPrefixesFeature.TransitionDuration);
          const clonedVal = pinned(smallListDeepClone2(durations, timeDeepClone));
          this.durations = [clonedVal, prefixes];
          this.hasAny = true;
        }
        const delays3 = this.delays;
        if (delays3 !== null) {
          const [v, prefixes] = delays3;
          if (!smallListEql<Vec<Time>, Time, Time>(delays, v, timeEql) && (prefixes & vp) !== vp) this.flush(dest, context);
        }
        const delays4 = this.delays;
        if (delays4 !== null) {
          const v = delays4[0];
          v.become(smallListDeepClone2(delays, timeDeepClone));
          this.delays = [this.delays![0], this.delays![1] | vp];
          this.delays = [this.delays[0], context.targets.prefixes(this.delays[1], CssPrefixesFeature.TransitionDelay)];
        } else {
          const prefixes = context.targets.prefixes(vp, CssPrefixesFeature.TransitionDelay);
          const clonedVal = pinned(smallListDeepClone2(delays, timeDeepClone));
          this.delays = [clonedVal, prefixes];
          this.hasAny = true;
        }
        const timingFunctions3 = this.timingFunctions;
        if (timingFunctions3 !== null) {
          const [v, prefixes] = timingFunctions3;
          if (
            !smallListEql<Vec<EasingFunction>, EasingFunction, EasingFunction>(timingFunctions, v, easingFunctionEql) &&
            (prefixes & vp) !== vp
          )
            this.flush(dest, context);
        }
        const timingFunctions4 = this.timingFunctions;
        if (timingFunctions4 !== null) {
          const v = timingFunctions4[0];
          v.become(smallListDeepClone(timingFunctions, easingFunctionDeepClone));
          this.timingFunctions = [this.timingFunctions![0], this.timingFunctions![1] | vp];
          this.timingFunctions = [
            this.timingFunctions[0],
            context.targets.prefixes(this.timingFunctions[1], CssPrefixesFeature.TransitionTimingFunction),
          ];
        } else {
          const prefixes = context.targets.prefixes(vp, CssPrefixesFeature.TransitionTimingFunction);
          const clonedVal = pinned(smallListDeepClone(timingFunctions, easingFunctionDeepClone));
          this.timingFunctions = [clonedVal, prefixes];
          this.hasAny = true;
        }
        this.hasShorthand = true;
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const x = prop.value;
        if (isTransitionProperty(x.propertyId)) {
          this.flush(dest, context);
          dest.push({
            kind: PropertyTablePropertyKind.Unparsed,
            value: x.getPrefixed(context.targets, CssPrefixesFeature.Transition),
          });
        } else {
          return false;
        }
        break;
      }
      case PropertyTablePropertyKind.Custom:
        // `transition` resets it, so it stays behind a buffered `transition`.
        if (eqlCaseInsensitiveAsciiCheckLength(customPropertyNameAsStr(prop.value.name), letters("transition-behavior")))
          this.flush(dest, context);
        return false;
      default:
        return false;
    }
    return true;
  }

  finalize(this: Pinned<TransitionHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    this.flush(dest, context);
  }

  flush(this: Pinned<TransitionHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    const hasShorthand = this.hasShorthand;
    this.hasShorthand = false;
    const old = this.properties;
    this.properties = null;
    let properties = old;
    const oldDurations = this.durations;
    this.durations = null;
    let durations = oldDurations;
    const oldDelays = this.delays;
    this.delays = null;
    let delays = oldDelays;
    const oldTimingFunctions = this.timingFunctions;
    this.timingFunctions = null;
    let timingFunctions = oldTimingFunctions;
    const p = properties;
    let rtlProperties: Pinned<Vec<PropertyId>> | null = p !== null ? expandProperties(properties![0], context) : null;
    const x = properties;
    const x2 = durations;
    const x3 = delays;
    const x4 = timingFunctions;
    if (x !== null && x2 !== null && x3 !== null && x4 !== null) {
      const properties2 = x[0];
      const durations2 = x2[0];
      const delays2 = x3[0];
      const timingFunctions2 = x4[0];
      // Find the intersection of prefixes with the same value.
      // Remove that from the prefixes of each of the properties. The remaining
      // prefixes will be handled by outputting individual properties below.
      const intersection = properties![1] & durations![1] & delays![1] & timingFunctions![1];
      // Only `transition` gives the prefixed copy the targets add its own times.
      const addsCopy = smallListSlice<Vec<PropertyId>, PropertyId>(properties2).some(x => popcount32(propertyIdPrefix(x)) > 1);
      if ((hasShorthand || addsCopy) && intersection !== 0) {
        const transitions = pinned(getTransitions(properties2, durations2, delays2, timingFunctions2));
        if (rtlProperties !== null) {
          const rtlTransitions = pinned(getTransitions(rtlProperties, durations2, delays2, timingFunctions2));
          context.addLogicalRule(
            { kind: PropertyTablePropertyKind.Transition, value: [transitions, intersection] },
            { kind: PropertyTablePropertyKind.Transition, value: [rtlTransitions, intersection] },
          );
        } else {
          dest.push({
            kind: PropertyTablePropertyKind.Transition,
            value: [pinned(smallListDeepClone(transitions, ownDeepCloneDeepClone)), intersection],
          });
        }
        properties = [properties![0], properties![1] & (~intersection & 255)];
        durations = [durations![0], durations![1] & (~intersection & 255)];
        timingFunctions = [timingFunctions![0], timingFunctions![1] & (~intersection & 255)];
        delays = [delays![0], delays![1] & (~intersection & 255)];
      }
    }
    const old2 = properties;
    properties = null;
    if (old2 !== null) {
      const [properties, prefix] = old2;
      if (prefix !== 0) {
        const rtlProperties2 = rtlProperties;
        rtlProperties = null;
        if (rtlProperties2 !== null) {
          context.addLogicalRule(
            { kind: PropertyTablePropertyKind.TransitionProperty, value: [properties, prefix] },
            { kind: PropertyTablePropertyKind.TransitionProperty, value: [rtlProperties2, prefix] },
          );
        } else {
          dest.push({ kind: PropertyTablePropertyKind.TransitionProperty, value: [properties, prefix] });
        }
      }
    }
    const old3 = durations;
    durations = null;
    if (old3 !== null) {
      const [durations, prefix] = old3;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.TransitionDuration, value: [durations, prefix] });
    }
    const old4 = delays;
    delays = null;
    if (old4 !== null) {
      const [delays, prefix] = old4;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.TransitionDelay, value: [delays, prefix] });
    }
    const old5 = timingFunctions;
    timingFunctions = null;
    if (old5 !== null) {
      const [timingFunctions, prefix] = old5;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.TransitionTimingFunction, value: [timingFunctions, prefix] });
    }
    this.reset();
  }

  reset(this: Pinned<TransitionHandler>): void {
    this.properties = null;
    this.durations = null;
    this.delays = null;
    this.timingFunctions = null;
    this.hasAny = false;
  }
}

function getTransitions(
  properties: Pinned<Vec<PropertyId>>,
  durations: Pinned<Vec<Time>>,
  delays: Pinned<Vec<Time>>,
  timingFunctions: Pinned<Vec<EasingFunction>>,
): Vec<Transition> {
  // transition-property determines the number of transitions. The values of other
  // properties are repeated to match this length.
  const transitions = pinned(smallListInitCapacity<Transition>(1));
  let durationsIdx: u32 = 0;
  let delaysIdx: u32 = 0;
  let timingIdx: u32 = 0;
  for (const propertyId of smallListSlice<Vec<PropertyId>, PropertyId>(properties)) {
    const duration: Time =
      smallListLen(durations) > durationsIdx
        ? timeDeepClone(smallListAt<Time>(durations, durationsIdx))
        : { kind: TimeKind.Seconds, value: Math.fround(0) };
    const delay: Time =
      smallListLen(delays) > delaysIdx
        ? timeDeepClone(smallListAt<Time>(delays, delaysIdx))
        : { kind: TimeKind.Seconds, value: Math.fround(0) };
    const timingFunction: EasingFunction =
      smallListLen(timingFunctions) > timingIdx
        ? easingFunctionDeepClone(smallListAt<EasingFunction>(timingFunctions, timingIdx))
        : { kind: EasingFunctionKind.Ease };
    durationsIdx = cycleBump(durationsIdx, smallListLen(durations));
    delaysIdx = cycleBump(delaysIdx, smallListLen(delays));
    timingIdx = cycleBump(timingIdx, smallListLen(timingFunctions));
    const transition: Transition = new Transition(propertyId, duration, delay, timingFunction);
    const prefixToIter = vendorPrefixOrNone(propertyIdPrefix(propertyId));
    // Expand vendor prefixes into multiple transitions.
    // Cloning for every iteration costs at most one extra clone of a
    // small value.
    for (const prefixFlag of VENDOR_PREFIX_FIELDS) {
      if ((prefixToIter & prefixFlag) === prefixFlag) {
        let t = transition.deepClone();
        t = t.withProperty(propertyIdWithPrefix(propertyId, prefixFlag));
        smallListAppend(transitions, t);
      }
    }
  }
  return transitions.moved();
}

function cycleBump(idx: u32, len: u32): u32 {
  "use inline";
  idx = ((idx + 1) >>> 0) % len;
  return idx;
}

function expandProperties(properties: Pinned<Vec<PropertyId>>, context: Pinned<PropertyHandlerContext>): Pinned<Vec<PropertyId>> | null {
  let rtlProperties: Pinned<Vec<PropertyId>> | null = null;
  let i: u32 = 0;
  // Expand logical properties in place.
  while (i < smallListLen(properties)) {
    const result = getLogicalProperties(smallListAt<PropertyId>(properties, i));
    if (result.kind === LogicalPropertyIdKind.Block) {
      const feature = result.first;
      const block = result.second;
      if (context.shouldCompileLogical(feature)) {
        replace(properties, block, i);
        if (rtlProperties !== null) replace(rtlProperties, block, i);
        i = (i + 1) >>> 0;
        continue;
      }
    }
    done2: {
      if (result.kind === LogicalPropertyIdKind.Inline) {
        const feature = result.first;
        const ltr = result.second;
        const rtl = result.third;
        if (context.shouldCompileLogical(feature)) {
          // Clone properties to create RTL version only when needed.
          if (rtlProperties === null) rtlProperties = pinned(smallListDeepClone(properties, genericsPropertyIdDeepClone));
          replace(properties, ltr, i);
          if (rtlProperties !== null) replace(rtlProperties, rtl, i);
          i = (i + ltr.length) >>> 0;
          break done2;
        }
      }
      const index = i;
      // Expand vendor prefixes for targets.
      propertyIdSetPrefixesForTargets(oneOf(smallListSliceMut<Vec<PropertyId>, PropertyId>(properties), index), context.targets);
      // Expand mask properties, which use different vendor-prefixed names.
      const propertyId = getWebkitMaskProperty(smallListAt<PropertyId>(properties, index));
      if (
        propertyId !== null &&
        (context.targets.prefixes(VENDOR_PREFIX_NONE, CssPrefixesFeature.MaskBorder) & VENDOR_PREFIX_WEBKIT) === VENDOR_PREFIX_WEBKIT
      ) {
        smallListInsert(properties, index, propertyId);
        i = (i + 1) >>> 0;
      }
      if (rtlProperties !== null) {
        propertyIdSetPrefixesForTargets(oneOf(smallListSliceMut<Vec<PropertyId>, PropertyId>(rtlProperties), index), context.targets);
        const propertyId = getWebkitMaskProperty(smallListAt<PropertyId>(rtlProperties, index));
        if (
          propertyId !== null &&
          (context.targets.prefixes(VENDOR_PREFIX_NONE, CssPrefixesFeature.MaskBorder) & VENDOR_PREFIX_WEBKIT) === VENDOR_PREFIX_WEBKIT
        )
          smallListInsert(rtlProperties, index, propertyId);
      }
      i = (i + 1) >>> 0;
    }
  }
  return rtlProperties;
}

function replace(propertiez: Pinned<Vec<PropertyId>>, props: Lasting<PropertyId[]>, i: u32): void {
  "use inline";
  const next = props[0];
  smallListSliceMut<Vec<PropertyId>, PropertyId>(propertiez)[i] = next;
  if (props.length > 1) smallListInsertSlice(propertiez, (i + 1) >>> 0, subarray(props, 1));
}

const enum LogicalPropertyIdKind {
  None,
  Block,
  Inline,
}
type LogicalPropertyId =
  | { readonly kind: LogicalPropertyIdKind.None }
  | { readonly kind: LogicalPropertyIdKind.Block; readonly first: CssCompatFeature; readonly second: Lasting<PropertyId[]> }
  | {
      readonly kind: LogicalPropertyIdKind.Inline;
      readonly first: CssCompatFeature;
      readonly second: Lasting<PropertyId[]>;
      readonly third: Lasting<PropertyId[]>;
    };

function getLogicalProperties(propertyId: PropertyId): LogicalPropertyId {
  switch (propertyId.kind) {
    case PropertyIdKind.BlockSize:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalSize, second: [{ kind: PropertyIdKind.Height }] };
    case PropertyIdKind.InlineSize:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalSize,
        second: [{ kind: PropertyIdKind.Width }],
        third: [{ kind: PropertyIdKind.Height }],
      };
    case PropertyIdKind.MinBlockSize:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalSize, second: [{ kind: PropertyIdKind.MinHeight }] };
    case PropertyIdKind.MaxBlockSize:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalSize, second: [{ kind: PropertyIdKind.MaxHeight }] };
    case PropertyIdKind.MinInlineSize:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalSize,
        second: [{ kind: PropertyIdKind.MinWidth }],
        third: [{ kind: PropertyIdKind.MinHeight }],
      };
    case PropertyIdKind.MaxInlineSize:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalSize,
        second: [{ kind: PropertyIdKind.MaxWidth }],
        third: [{ kind: PropertyIdKind.MaxHeight }],
      };
    case PropertyIdKind.InsetBlockStart:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalInset, second: [{ kind: PropertyIdKind.Top }] };
    case PropertyIdKind.InsetBlockEnd:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalInset, second: [{ kind: PropertyIdKind.Bottom }] };
    case PropertyIdKind.InsetInlineStart:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalInset,
        second: [{ kind: PropertyIdKind.Left }],
        third: [{ kind: PropertyIdKind.Right }],
      };
    case PropertyIdKind.InsetInlineEnd:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalInset,
        second: [{ kind: PropertyIdKind.Right }],
        third: [{ kind: PropertyIdKind.Left }],
      };
    case PropertyIdKind.InsetBlock:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalInset,
        second: [{ kind: PropertyIdKind.Top }, { kind: PropertyIdKind.Bottom }],
      };
    case PropertyIdKind.InsetInline:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalInset,
        second: [{ kind: PropertyIdKind.Left }, { kind: PropertyIdKind.Right }],
      };
    case PropertyIdKind.Inset:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalInset,
        second: [
          { kind: PropertyIdKind.Top },
          { kind: PropertyIdKind.Bottom },
          { kind: PropertyIdKind.Left },
          { kind: PropertyIdKind.Right },
        ],
      };
    case PropertyIdKind.MarginBlockStart:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalMargin, second: [{ kind: PropertyIdKind.MarginTop }] };
    case PropertyIdKind.MarginBlockEnd:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalMargin, second: [{ kind: PropertyIdKind.MarginBottom }] };
    case PropertyIdKind.MarginInlineStart:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalMargin,
        second: [{ kind: PropertyIdKind.MarginLeft }],
        third: [{ kind: PropertyIdKind.MarginRight }],
      };
    case PropertyIdKind.MarginInlineEnd:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalMargin,
        second: [{ kind: PropertyIdKind.MarginRight }],
        third: [{ kind: PropertyIdKind.MarginLeft }],
      };
    case PropertyIdKind.MarginBlock:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalMargin,
        second: [{ kind: PropertyIdKind.MarginTop }, { kind: PropertyIdKind.MarginBottom }],
      };
    case PropertyIdKind.MarginInline:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalMargin,
        second: [{ kind: PropertyIdKind.MarginLeft }, { kind: PropertyIdKind.MarginRight }],
      };
    case PropertyIdKind.PaddingBlockStart:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalPadding, second: [{ kind: PropertyIdKind.PaddingTop }] };
    case PropertyIdKind.PaddingBlockEnd:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalPadding,
        second: [{ kind: PropertyIdKind.PaddingBottom }],
      };
    case PropertyIdKind.PaddingInlineStart:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalPadding,
        second: [{ kind: PropertyIdKind.PaddingLeft }],
        third: [{ kind: PropertyIdKind.PaddingRight }],
      };
    case PropertyIdKind.PaddingInlineEnd:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalPadding,
        second: [{ kind: PropertyIdKind.PaddingRight }],
        third: [{ kind: PropertyIdKind.PaddingLeft }],
      };
    case PropertyIdKind.PaddingBlock:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalPadding,
        second: [{ kind: PropertyIdKind.PaddingTop }, { kind: PropertyIdKind.PaddingBottom }],
      };
    case PropertyIdKind.PaddingInline:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalPadding,
        second: [{ kind: PropertyIdKind.PaddingLeft }, { kind: PropertyIdKind.PaddingRight }],
      };
    case PropertyIdKind.BorderBlockStart:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalBorders, second: [{ kind: PropertyIdKind.BorderTop }] };
    case PropertyIdKind.BorderBlockStartWidth:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderTopWidth }],
      };
    case PropertyIdKind.BorderBlockStartColor:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderTopColor }],
      };
    case PropertyIdKind.BorderBlockStartStyle:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderTopStyle }],
      };
    case PropertyIdKind.BorderBlockEnd:
      return { kind: LogicalPropertyIdKind.Block, first: CssCompatFeature.LogicalBorders, second: [{ kind: PropertyIdKind.BorderBottom }] };
    case PropertyIdKind.BorderBlockEndWidth:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderBottomWidth }],
      };
    case PropertyIdKind.BorderBlockEndColor:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderBottomColor }],
      };
    case PropertyIdKind.BorderBlockEndStyle:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderBottomStyle }],
      };
    case PropertyIdKind.BorderInlineStart:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderLeft }],
        third: [{ kind: PropertyIdKind.BorderRight }],
      };
    case PropertyIdKind.BorderInlineStartWidth:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderLeftWidth }],
        third: [{ kind: PropertyIdKind.BorderRightWidth }],
      };
    case PropertyIdKind.BorderInlineStartColor:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderLeftColor }],
        third: [{ kind: PropertyIdKind.BorderRightColor }],
      };
    case PropertyIdKind.BorderInlineStartStyle:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderLeftStyle }],
        third: [{ kind: PropertyIdKind.BorderRightStyle }],
      };
    case PropertyIdKind.BorderInlineEnd:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderRight }],
        third: [{ kind: PropertyIdKind.BorderLeft }],
      };
    case PropertyIdKind.BorderInlineEndWidth:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderRightWidth }],
        third: [{ kind: PropertyIdKind.BorderLeftWidth }],
      };
    case PropertyIdKind.BorderInlineEndColor:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderRightColor }],
        third: [{ kind: PropertyIdKind.BorderLeftColor }],
      };
    case PropertyIdKind.BorderInlineEndStyle:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderRightStyle }],
        third: [{ kind: PropertyIdKind.BorderLeftStyle }],
      };
    case PropertyIdKind.BorderBlock:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderTop }, { kind: PropertyIdKind.BorderBottom }],
      };
    case PropertyIdKind.BorderBlockColor:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderTopColor }, { kind: PropertyIdKind.BorderBottomColor }],
      };
    case PropertyIdKind.BorderBlockWidth:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderTopWidth }, { kind: PropertyIdKind.BorderBottomWidth }],
      };
    case PropertyIdKind.BorderBlockStyle:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderTopStyle }, { kind: PropertyIdKind.BorderBottomStyle }],
      };
    case PropertyIdKind.BorderInline:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderLeft }, { kind: PropertyIdKind.BorderRight }],
      };
    case PropertyIdKind.BorderInlineColor:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderLeftColor }, { kind: PropertyIdKind.BorderRightColor }],
      };
    case PropertyIdKind.BorderInlineWidth:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderLeftWidth }, { kind: PropertyIdKind.BorderRightWidth }],
      };
    case PropertyIdKind.BorderInlineStyle:
      return {
        kind: LogicalPropertyIdKind.Block,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderLeftStyle }, { kind: PropertyIdKind.BorderRightStyle }],
      };
    case PropertyIdKind.BorderStartStartRadius:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderTopLeftRadius, value: VENDOR_PREFIX_NONE }],
        third: [{ kind: PropertyIdKind.BorderTopRightRadius, value: VENDOR_PREFIX_NONE }],
      };
    case PropertyIdKind.BorderStartEndRadius:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderTopRightRadius, value: VENDOR_PREFIX_NONE }],
        third: [{ kind: PropertyIdKind.BorderTopLeftRadius, value: VENDOR_PREFIX_NONE }],
      };
    case PropertyIdKind.BorderEndStartRadius:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderBottomLeftRadius, value: VENDOR_PREFIX_NONE }],
        third: [{ kind: PropertyIdKind.BorderBottomRightRadius, value: VENDOR_PREFIX_NONE }],
      };
    case PropertyIdKind.BorderEndEndRadius:
      return {
        kind: LogicalPropertyIdKind.Inline,
        first: CssCompatFeature.LogicalBorders,
        second: [{ kind: PropertyIdKind.BorderBottomRightRadius, value: VENDOR_PREFIX_NONE }],
        third: [{ kind: PropertyIdKind.BorderBottomLeftRadius, value: VENDOR_PREFIX_NONE }],
      };
    default:
      return { kind: LogicalPropertyIdKind.None };
  }
}

function isTransitionProperty(propertyId: PropertyId): boolean {
  "use inline";
  switch (propertyId.kind) {
    case PropertyIdKind.TransitionProperty:
    case PropertyIdKind.TransitionDuration:
    case PropertyIdKind.TransitionDelay:
    case PropertyIdKind.TransitionTimingFunction:
    case PropertyIdKind.Transition:
      return true;
    default:
      return false;
  }
}

export function transitionParse(input: Pinned<Parser>): Transition {
  return Transition.parse(input);
}
