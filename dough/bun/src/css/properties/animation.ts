"use on demand";
"use among threads";
import { bytesOf32 } from "../../../rust/buf.ts";
import { type Bytes, isSame, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { isSameInAnyCase } from "../../../rust/highway.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlAnyCaseInsensitiveAscii, eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import {
  CssTokenKind,
  EnumPropertyParse,
  EnumPropertyToCss,
  type Parser,
  type ParserOptions,
  parseString,
  parserOptsCssModules,
  toCss2,
} from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError } from "../error.ts";
import {
  animationDirectionEql,
  animationFillModeEql,
  animationIterationCountEql,
  animationPlayStateEql,
  animationTimelineEql,
  customIdentHash,
  easingFunctionEql,
  genericsEqlCssEql_U8s,
  genericsHash_U8s,
} from "../generics.ts";
import type { Printer } from "../printer.ts";
import { type TokenOrValue, TokenOrValueKind, UnparsedProperty } from "./custom.ts";
import { type PropertyId, type PropertyTableProperty, PropertyTablePropertyKind } from "./property-table.ts";
import {
  type EasingFunction,
  EasingFunctionKind,
  easingFunctionIsEase,
  easingFunctionIsIdent,
  easingFunctionParse,
  easingFunctionToCss,
} from "../values/easing.ts";
import {
  customIdentEql,
  customIdentParse,
  customIdentToCssWithOptions,
  dashedIdentParse,
  dashedIdentToCss,
  isReservedCustomIdent,
  newCustomIdent,
} from "../values/ident.ts";
import { cssNumberFnsParse, cssNumberFnsToCss } from "../values/number.ts";
import { type Time, TimeKind, timeEql, timeIsZero, timeParse, timeToCss } from "../values/time.ts";
import type { Wyhash } from "../../wyhash/index.ts";

/** A value for the [animation-direction](https://drafts.csswg.org/css-animations/#animation-direction) property. */
export const enum AnimationDirection {
  /** The animation is played as specified */
  Normal,
  /** The animation is played in reverse. */
  Reverse,
  /** The animation iterations alternate between forward and reverse. */
  Alternate,
  /** The animation iterations alternate between forward and reverse, with reverse occurring first. */
  AlternateReverse,
}

/** A value for the [animation-fill-mode](https://drafts.csswg.org/css-animations/#animation-fill-mode) property. */
export const enum AnimationFillMode {
  /** The animation has no effect while not playing. */
  None,
  /** After the animation, the ending values are applied. */
  Forwards,
  /** Before the animation, the starting values are applied. */
  Backwards,
  /** Both forwards and backwards apply. */
  Both,
}

/** A value for the [animation-play-state](https://drafts.csswg.org/css-animations/#animation-play-state) property. */
export const enum AnimationPlayState {
  /** The animation is playing. */
  Running,
  /** The animation is paused. */
  Paused,
}

const IS_KEYWORD_TABLE: Lasting<Bytes[]> = [letters("infinite"), letters("auto")];

export function equalsAnimationIterationCount(
  animationIterationCount: AnimationIterationCount,
  animationIterationCount2: AnimationIterationCount,
): boolean {
  switch (animationIterationCount.kind) {
    case AnimationIterationCountKind.Number:
      return (
        animationIterationCount2.kind === AnimationIterationCountKind.Number &&
        animationIterationCount.value === animationIterationCount2.value
      );
    case AnimationIterationCountKind.Infinite:
      return animationIterationCount2.kind === AnimationIterationCountKind.Infinite;
  }
}

export function equalsAnimationTimeline(animationTimeline: AnimationTimeline, animationTimeline2: AnimationTimeline): boolean {
  switch (animationTimeline.kind) {
    case AnimationTimelineKind.Auto:
      return animationTimeline2.kind === AnimationTimelineKind.Auto;
    case AnimationTimelineKind.None:
      return animationTimeline2.kind === AnimationTimelineKind.None;
    case AnimationTimelineKind.DashedIdent:
      return animationTimeline2.kind === AnimationTimelineKind.DashedIdent && isSame(animationTimeline.value, animationTimeline2.value);
  }
}

/** A value for the [animation](https://drafts.csswg.org/css-animations/#animation) shorthand property. */
export class Animation implements Value {
  constructor(
    /** The animation name. */
    public name: AnimationName,
    /** The animation duration. */
    public duration: Time,
    /** The easing function for the animation. */
    public timingFunction: EasingFunction,
    /** The number of times the animation will run. */
    public iterationCount: AnimationIterationCount,
    /** The direction of the animation. */
    public direction: AnimationDirection,
    /** The current play state of the animation. */
    public playState: AnimationPlayState,
    /** The animation delay. */
    public delay: Time,
    /** The animation fill mode. */
    public fillMode: AnimationFillMode,
    /** The animation timeline. */
    public timeline: AnimationTimeline,
  ) {}

  moved(): Animation {
    return new Animation(
      this.name,
      this.duration,
      this.timingFunction,
      this.iterationCount,
      this.direction,
      this.playState,
      this.delay,
      this.fillMode,
      this.timeline,
    );
  }

  become(this: Pinned<Animation>, other: Animation): void {
    this.name = other.name;
    this.duration = other.duration;
    this.timingFunction = other.timingFunction;
    this.iterationCount = other.iterationCount;
    this.direction = other.direction;
    this.playState = other.playState;
    this.delay = other.delay;
    this.fillMode = other.fillMode;
    this.timeline = other.timeline;
  }

  eql(this: Pinned<Animation>, other: Pinned<Animation>): boolean {
    return (
      animationNameEql(this.name, other.name) &&
      timeEql(this.duration, other.duration) &&
      easingFunctionEql(this.timingFunction, other.timingFunction) &&
      animationIterationCountEql(this.iterationCount, other.iterationCount) &&
      animationDirectionEql(this.direction, other.direction) &&
      animationPlayStateEql(this.playState, other.playState) &&
      timeEql(this.delay, other.delay) &&
      animationFillModeEql(this.fillMode, other.fillMode) &&
      animationTimelineEql(this.timeline, other.timeline)
    );
  }

  deepClone(this: Pinned<Animation>): Animation {
    "use inline";
    return new Animation(
      this.name,
      this.duration,
      this.timingFunction,
      this.iterationCount,
      this.direction,
      this.playState,
      this.delay,
      this.fillMode,
      animationTimelineDeepClone(this.timeline),
    );
  }

  static parse(input: Pinned<Parser>): Animation {
    let name: AnimationName | null = null;
    let duration: Time | null = null;
    let timingFunction: EasingFunction | null = null;
    let iterationCount: AnimationIterationCount | null = null;
    let direction: AnimationDirection | null = null;
    let playState: AnimationPlayState | null = null;
    let delay: Time | null = null;
    let fillMode: AnimationFillMode | null = null;
    let timeline: AnimationTimeline | null = null;
    for (;;) {
      if (duration === null) {
        const result = caught(() => input.tryParse<Time>(timeParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          duration = result;
          continue;
        }
      }
      if (timingFunction === null) {
        const result = caught(
          () => input.tryParse<EasingFunction>(easingFunctionParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          timingFunction = result;
          continue;
        }
      }
      if (delay === null) {
        const result = caught(() => input.tryParse<Time>(timeParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          delay = result;
          continue;
        }
      }
      if (iterationCount === null) {
        const result = caught(
          () => input.tryParse<AnimationIterationCount>(animationIterationCountParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          iterationCount = result;
          continue;
        }
      }
      if (direction === null) {
        const result = caught(
          () => input.tryParse<AnimationDirection>(animationDirectionParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          direction = result;
          continue;
        }
      }
      if (fillMode === null) {
        const result = caught(
          () => input.tryParse<AnimationFillMode>(animationFillModeParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          fillMode = result;
          continue;
        }
      }
      if (playState === null) {
        const result = caught(
          () => input.tryParse<AnimationPlayState>(animationPlayStateParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          playState = result;
          continue;
        }
      }
      if (name === null) {
        const result = caught(
          () => input.tryParse<AnimationName>(animationNameParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          name = result;
          continue;
        }
      }
      if (timeline === null) {
        const result = caught(
          () => input.tryParse<AnimationTimeline>(animationTimelineParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          timeline = result;
          continue;
        }
      }
      break;
    }
    return new Animation(
      name ?? { kind: AnimationNameKind.None },
      /* duration */ duration ?? { kind: TimeKind.Seconds, value: Math.fround(0) },
      /* timingFunction */ timingFunction ?? { kind: EasingFunctionKind.Ease },
      iterationCount ?? { kind: AnimationIterationCountKind.Number, value: Math.fround(1) },
      direction ?? AnimationDirection.Normal,
      playState ?? AnimationPlayState.Running,
      /* delay */ delay ?? { kind: TimeKind.Seconds, value: Math.fround(0) },
      fillMode ?? AnimationFillMode.None,
      timeline ?? { kind: AnimationTimelineKind.Auto },
    );
  }

  toCss(this: Pinned<Animation>, dest: Pinned<Printer>): true | ThrownPrintErr {
    // Extract the inner string slice up front so both the ident and
    // string variants share one code path.
    const name = this.name;
    let nameStr: Bytes | null;
    switch (name.kind) {
      case AnimationNameKind.None:
        nameStr = null;
        break;
      case AnimationNameKind.Ident:
        nameStr = name.value;
        break;
      case AnimationNameKind.String:
        nameStr = name.value;
        break;
    }
    // Unlike lightningcss — which only emits the components when a name is
    // present and relies on its declaration handler to never serialize a
    // name-less shorthand — Bun prints the `Animation` struct directly, so
    // the components must be emitted even when the name is `none`; otherwise
    // `animation: 2s` would collapse to `none` and lose its duration. The
    // keyword-disambiguation checks (a name spelled like a component keyword
    // forces that component to be shown) only apply when there is a name.
    let wroteAny: boolean = false;
    if (!timeIsZero(this.duration) || !timeIsZero(this.delay)) {
      if (wroteAny) {
        const result = dest.writeChar(ch(" "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = timeToCss(this.duration, dest);
      if (result instanceof ThrownPrintErr) return result;
      wroteAny = true;
    }
    if (!easingFunctionIsEase(this.timingFunction) || (nameStr !== null && easingFunctionIsIdent(nameStr))) {
      if (wroteAny) {
        const result = dest.writeChar(ch(" "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = easingFunctionToCss(this.timingFunction, dest);
      if (result instanceof ThrownPrintErr) return result;
      wroteAny = true;
    }
    if (!timeIsZero(this.delay)) {
      if (wroteAny) {
        const result = dest.writeChar(ch(" "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = timeToCss(this.delay, dest);
      if (result instanceof ThrownPrintErr) return result;
      wroteAny = true;
    }
    if (
      !equalsAnimationIterationCount(this.iterationCount, animationIterationCountDefault()) ||
      (nameStr !== null && isSameInAnyCase(nameStr, letters("infinite"), true))
    ) {
      if (wroteAny) {
        const result = dest.writeChar(ch(" "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = animationIterationCountToCss(this.iterationCount, dest);
      if (result instanceof ThrownPrintErr) return result;
      wroteAny = true;
    }
    let holds = this.direction !== animationDirectionDefault();
    if (!holds) {
      if (nameStr !== null) {
        let result: AnimationDirection | ThrownParseErrorParserError;
        try {
          result = parseString<AnimationDirection>(nameStr, animationDirectionParse);
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          result = e;
        }
        holds = !(result instanceof ThrownParseErrorParserError);
      } else {
        holds = false;
      }
    }
    if (holds) {
      if (wroteAny) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
      const css = animationDirectionToCss(this.direction, dest);
      if (css instanceof ThrownPrintErr) return css;
      wroteAny = true;
    }
    let holds2 = this.fillMode !== animationFillModeDefault();
    if (!holds2) {
      if (nameStr !== null) {
        const n = nameStr;
        const it =
          !isSameInAnyCase(n, letters("none"), true) &&
          !(caught(() => parseString(n, animationFillModeParse), ThrownParseErrorParserError) instanceof ThrownParseErrorParserError);
        holds2 = it;
      } else {
        holds2 = false;
      }
    }
    if (holds2) {
      if (wroteAny) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
      const css = animationFillModeToCss(this.fillMode, dest);
      if (css instanceof ThrownPrintErr) return css;
      wroteAny = true;
    }
    let holds3 = this.playState !== animationPlayStateDefault();
    if (!holds3) {
      if (nameStr !== null) {
        let result: AnimationPlayState | ThrownParseErrorParserError;
        try {
          result = parseString<AnimationPlayState>(nameStr, animationPlayStateParse);
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          result = e;
        }
        holds3 = !(result instanceof ThrownParseErrorParserError);
      } else {
        holds3 = false;
      }
    }
    if (holds3) {
      if (wroteAny) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
      const css = animationPlayStateToCss(this.playState, dest);
      if (css instanceof ThrownPrintErr) return css;
      wroteAny = true;
    }
    // A `none` name is redundant once other components were written, so only
    // emit the name when it is a real name or nothing else was written.
    if (this.name.kind !== AnimationNameKind.None || !wroteAny) {
      if (wroteAny) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
      const css = animationNameToCss(this.name, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    if (this.name.kind !== AnimationNameKind.None && !equalsAnimationTimeline(this.timeline, animationTimelineDefault())) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = animationTimelineToCss(this.timeline, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepCloneDeepClone(this: Pinned<Animation>): Animation {
    return this.deepClone();
  }

  static parseParser(input: Pinned<Parser>): Animation {
    return Animation.parse(input);
  }

  toCssPrinter(this: Pinned<Animation>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords10GetAsciiCaseInsensitive(key: Bytes): AnimationDirection | null {
  if (isTextInAnyCase(key, "normal")) return AnimationDirection.Normal;
  if (isTextInAnyCase(key, "reverse")) return AnimationDirection.Reverse;
  if (isTextInAnyCase(key, "alternate")) return AnimationDirection.Alternate;
  if (isTextInAnyCase(key, "alternate-reverse")) return AnimationDirection.AlternateReverse;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords11GetAsciiCaseInsensitive(key: Bytes): AnimationPlayState | null {
  if (isTextInAnyCase(key, "running")) return AnimationPlayState.Running;
  if (isTextInAnyCase(key, "paused")) return AnimationPlayState.Paused;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords12GetAsciiCaseInsensitive(key: Bytes): AnimationFillMode | null {
  if (isTextInAnyCase(key, "none")) return AnimationFillMode.None;
  if (isTextInAnyCase(key, "both")) return AnimationFillMode.Both;
  if (isTextInAnyCase(key, "forwards")) return AnimationFillMode.Forwards;
  if (isTextInAnyCase(key, "backwards")) return AnimationFillMode.Backwards;
  return null;
}

export function animationNameDeepClone(self: AnimationName): AnimationName {
  "use inline";
  switch (self.kind) {
    case AnimationNameKind.None:
      return { kind: AnimationNameKind.None };
    case AnimationNameKind.Ident:
      return { kind: AnimationNameKind.Ident, value: self.value };
    case AnimationNameKind.String:
      return { kind: AnimationNameKind.String, value: self.value };
  }
}

export function animationNameEql(self: AnimationName, other: AnimationName): boolean {
  if (self.kind === AnimationNameKind.None && other.kind === AnimationNameKind.None) return true;
  if (self.kind === AnimationNameKind.Ident && other.kind === AnimationNameKind.Ident) return customIdentEql(self.value, other.value);
  if (self.kind === AnimationNameKind.String && other.kind === AnimationNameKind.String) {
    return genericsEqlCssEql_U8s(self.value, other.value);
  }
  return false;
}

export function animationNameHash(self: AnimationName, hasher: Pinned<Wyhash>): void {
  "use inline";
  switch (self.kind) {
    case AnimationNameKind.None:
      hasher.update(bytesOf32(0));
      return;
    case AnimationNameKind.Ident: {
      const f0 = self.value;
      hasher.update(bytesOf32(1));
      customIdentHash(f0, hasher);
      return;
    }
    case AnimationNameKind.String: {
      const f0 = self.value;
      hasher.update(bytesOf32(2));
      genericsHash_U8s(f0, hasher);
      return;
    }
  }
}

/** A value for the [animation-name](https://drafts.csswg.org/css-animations/#animation-name) property. */
export const enum AnimationNameKind {
  /** The `none` keyword. */
  None,
  /** An identifier of a `@keyframes` rule. */
  Ident,
  /** A `<string>` name of a `@keyframes` rule. */
  String,
}
export type AnimationName =
  | { readonly kind: AnimationNameKind.None }
  | { readonly kind: AnimationNameKind.Ident; readonly value: Bytes }
  | { readonly kind: AnimationNameKind.String; readonly value: Bytes };

export function animationNameParse(input: Pinned<Parser>): AnimationName {
  // `none` keyword, then `<string>`, else `<custom-ident>`.
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("none"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: AnimationNameKind.None };
  const s = caught(() => input.tryParse<Bytes>(i => i.expectString()), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(s instanceof ThrownParseErrorParserError)) return { kind: AnimationNameKind.String, value: s };
  const ident = customIdentParse(input);
  return { kind: AnimationNameKind.Ident, value: ident };
}

export function animationNameToCss(self: AnimationName, dest: Pinned<Printer>): true | ThrownPrintErr {
  const cssModule = dest.cssModule;
  const cssModuleAnimationEnabled = cssModule !== null && cssModule.config.animation;
  switch (self.kind) {
    case AnimationNameKind.None:
      return dest.writeStrString("none");
    case AnimationNameKind.Ident:
      return customIdentToCssWithOptions(self.value, dest, cssModuleAnimationEnabled);
    case AnimationNameKind.String: {
      const name = self.value;
      // CSS-wide keywords and `none` cannot remove quotes
      if (eqlCaseInsensitiveAsciiCheckLength(name, letters("none")) || isReservedCustomIdent(name)) return dest.serializeString(name);
      return dest.writeIdent(name, cssModuleAnimationEnabled);
    }
  }
}

/** The raw-token fallback of `animation` and `animation-name`. In a CSS module it tags the keyframes names. */
export function parseUnparsed(propertyId: PropertyId, input: Pinned<Parser>, options: Pinned<ParserOptions>): PropertyTableProperty {
  "use cold";
  const unparsed = pinned(UnparsedProperty.parse(propertyId, input, options));
  if (parserOptsCssModules(input.flags)) {
    const all = unparsed.value.v.all();
    for (let i = 0; i < all.length; i++) {
      const item = all[i];
      if (item.kind === TokenOrValueKind.Token && item.value.kind === CssTokenKind.Ident) {
        const ident = item.value.value;
        if (!isKeyword(ident)) {
          const ident2 = newCustomIdent(ident);
          if (ident2 !== null) {
            all[i] = { kind: TokenOrValueKind.AnimationName, value: { kind: AnimationNameKind.Ident, value: ident2 } } as TokenOrValue;
          }
        }
      }
    }
  }
  return { kind: PropertyTablePropertyKind.Unparsed, value: unparsed };
}

/** Whether `ident` is a keyword of the `animation` shorthand and so not the name of a `@keyframes` rule. */
function isKeyword(ident: Bytes): boolean {
  return (
    easingFunctionIsIdent(ident) ||
    animationDirectionFromAsciiCaseInsensitive(ident) !== null ||
    animationFillModeFromAsciiCaseInsensitive(ident) !== null ||
    animationPlayStateFromAsciiCaseInsensitive(ident) !== null ||
    eqlAnyCaseInsensitiveAscii(ident, IS_KEYWORD_TABLE)
  );
}

/** A value for the [animation-iteration-count](https://drafts.csswg.org/css-animations/#animation-iteration-count) property. */
export const enum AnimationIterationCountKind {
  /** The animation will repeat the specified number of times. */
  Number,
  /** The animation will repeat forever. */
  Infinite,
}
export type AnimationIterationCount =
  { readonly kind: AnimationIterationCountKind.Number; readonly value: f32 } | { readonly kind: AnimationIterationCountKind.Infinite };

function animationIterationCountParse(input: Pinned<Parser>): AnimationIterationCount {
  const result = caught(() => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: AnimationIterationCountKind.Number, value: result };
  input.expectIdentMatching(letters("infinite"));
  return { kind: AnimationIterationCountKind.Infinite };
}

function animationIterationCountToCss(self: AnimationIterationCount, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === AnimationIterationCountKind.Number) return cssNumberFnsToCss(self.value, dest);
  return dest.writeStr(letters("infinite"));
}

function animationIterationCountDefault(): AnimationIterationCount {
  return { kind: AnimationIterationCountKind.Number, value: Math.fround(1) };
}

function animationDirectionFromAsciiCaseInsensitive(ident: Bytes): AnimationDirection | null {
  return keywords10GetAsciiCaseInsensitive(ident);
}

function animationDirectionParse(input: Pinned<Parser>): AnimationDirection {
  return EnumPropertyParse<AnimationDirection>(input, animationDirectionFromAsciiCaseInsensitive);
}

function animationDirectionToCss(self: AnimationDirection, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<AnimationDirection>(self, dest, strFromAnimationDirection);
}

function strFromAnimationDirection(v: AnimationDirection): string {
  "use inline";
  switch (v) {
    case AnimationDirection.Normal:
      return "normal";
    case AnimationDirection.Reverse:
      return "reverse";
    case AnimationDirection.Alternate:
      return "alternate";
    default:
      return "alternate-reverse";
  }
}

function animationDirectionDefault(): AnimationDirection {
  return AnimationDirection.Normal;
}

function animationPlayStateFromAsciiCaseInsensitive(ident: Bytes): AnimationPlayState | null {
  return keywords11GetAsciiCaseInsensitive(ident);
}

function animationPlayStateParse(input: Pinned<Parser>): AnimationPlayState {
  return EnumPropertyParse<AnimationPlayState>(input, animationPlayStateFromAsciiCaseInsensitive);
}

function animationPlayStateToCss(self: AnimationPlayState, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromAnimationPlayState);
}

function strFromAnimationPlayState(v: AnimationPlayState): string {
  "use inline";
  if (v === AnimationPlayState.Running) return "running";
  return "paused";
}

function animationPlayStateDefault(): AnimationPlayState {
  return AnimationPlayState.Running;
}

function animationFillModeFromAsciiCaseInsensitive(ident: Bytes): AnimationFillMode | null {
  return keywords12GetAsciiCaseInsensitive(ident);
}

function animationFillModeParse(input: Pinned<Parser>): AnimationFillMode {
  return EnumPropertyParse<AnimationFillMode>(input, animationFillModeFromAsciiCaseInsensitive);
}

function animationFillModeToCss(self: AnimationFillMode, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<AnimationFillMode>(self, dest, strFromAnimationFillMode);
}

function strFromAnimationFillMode(v: AnimationFillMode): string {
  "use inline";
  switch (v) {
    case AnimationFillMode.None:
      return "none";
    case AnimationFillMode.Forwards:
      return "forwards";
    case AnimationFillMode.Backwards:
      return "backwards";
    default:
      return "both";
  }
}

function animationFillModeDefault(): AnimationFillMode {
  return AnimationFillMode.None;
}

/** A value for the [animation-timeline](https://drafts.csswg.org/css-animations-2/#animation-timeline) property. */
export const enum AnimationTimelineKind {
  /** The animation's timeline is a DocumentTimeline, more specifically the default document timeline. */
  Auto,
  /** The animation is not associated with a timeline. */
  None,
  /** A timeline referenced by name. */
  DashedIdent,
}
export type AnimationTimeline =
  | { readonly kind: AnimationTimelineKind.Auto }
  | { readonly kind: AnimationTimelineKind.None }
  | { readonly kind: AnimationTimelineKind.DashedIdent; readonly value: Bytes };

function animationTimelineParse(input: Pinned<Parser>): AnimationTimeline {
  const state = input.state();
  const ident = caught(() => input.expectIdent(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(ident instanceof ThrownParseErrorParserError)) {
    if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("auto"))) return { kind: AnimationTimelineKind.Auto };
    if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("none"))) return { kind: AnimationTimelineKind.None };
    input.reset(state);
  } else {
    input.reset(state);
  }
  return { kind: AnimationTimelineKind.DashedIdent, value: dashedIdentParse(input) };
}

function animationTimelineToCss(self: AnimationTimeline, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case AnimationTimelineKind.Auto:
      return dest.writeStr(letters("auto"));
    case AnimationTimelineKind.None:
      return dest.writeStr(letters("none"));
    case AnimationTimelineKind.DashedIdent:
      return dashedIdentToCss(self.value, dest);
  }
}

function animationTimelineDefault(): AnimationTimeline {
  return { kind: AnimationTimelineKind.Auto };
}

function animationTimelineDeepClone(self: AnimationTimeline): AnimationTimeline {
  switch (self.kind) {
    case AnimationTimelineKind.Auto:
      return { kind: AnimationTimelineKind.Auto };
    case AnimationTimelineKind.None:
      return { kind: AnimationTimelineKind.None };
    case AnimationTimelineKind.DashedIdent:
      return { kind: AnimationTimelineKind.DashedIdent, value: self.value };
  }
}
