"use on demand";
"use among threads";
import { stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, cut, isText } from "../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { jsWhitespaceLen, trimJsWhitespace, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { ThrownMediaQueryParseError } from "./records.ts";
import { startsWithWhiteSpace } from "../text.ts";

export const enum MediaKind {
  QueryList,
  Query,
  Type,
  FeatureExpression,
  Feature,
  Colon,
  Value,
  Keyword,
  Url,
  /** The parser gave it no type. Prettier calls that `media-unknown`. */
  Unknown,
}

export class MediaNode implements Value {
  constructor(
    readonly kind: MediaKind,
    readonly value: Bytes,
    /** `null` if it isn't a container. */
    readonly nodes: Pinned<Vec<MediaNode>> | null,
  ) {}
}

function leaf(kind: MediaKind, value: Bytes): MediaNode {
  return new MediaNode(kind, value, null);
}

function parseMediaFeature(string_: Bytes): Vec<MediaNode> {
  const modes = pinned(vecOf<Mode>([{ kind: ModeKind.Normal }]));
  let normalized: Bytes;
  if (string_.length >= 2 && string_[0] === ch("(") && string_[string_.length - 1] === ch(")")) {
    const inner = cut(string_, 1, string_.length - 1);
    normalized = inner;
  } else {
    normalized = string_;
  }
  let featureEnd: usize = normalized.length;
  let value: Bytes | null = null;
  for (let i = 0; i < normalized.length; i++) {
    const character = normalized[i];
    if (character === 39 || character === 34) {
      if (modes.length === 0) throw new ThrownMediaQueryParseError(true);
      const mode = modes.room[modes.length - 1];
      if (mode.kind === ModeKind.Interpolation) {
        modes.push({ kind: ModeKind.String, value: character });
      } else if (mode.kind === ModeKind.String) {
        const quote = mode.value;
        if (quote === character && (i === 0 || normalized[i - 1] !== ch("\\"))) modes.length > 0 ? modes.pop() : null;
      }
    }
    if (character === ch("{")) {
      modes.push({ kind: ModeKind.Interpolation });
    } else if (character === ch("}")) {
      if (modes.length > 0) modes.pop();
    }
    if (modes.length === 0) throw new ThrownMediaQueryParseError(true);
    if (modes.room[modes.length - 1].kind === ModeKind.Normal && character === ch(":")) {
      featureEnd = i;
      value = trimJsWhitespace(cut(normalized, i + 1));
      break;
    }
  }
  const result = pinned(vecOf([leaf(MediaKind.Feature, trimJsWhitespace(cut(normalized, 0, featureEnd)))]));
  if (value !== null) {
    result.push(leaf(MediaKind.Colon, letters(":")));
    result.push(leaf(MediaKind.Value, value));
  }
  return result.moved();
}

const enum ModeKind {
  Normal,
  String,
  Interpolation,
}
type Mode =
  { readonly kind: ModeKind.Normal } | { readonly kind: ModeKind.String; readonly value: u8 } | { readonly kind: ModeKind.Interpolation };

function parseMediaQuery(string_: Bytes): Vec<MediaNode> {
  const result = pinned(new Vec<[MediaKind | null, MediaNode]>());
  let localLevel: i32 = 0;
  // Start of the element being read, and whether it's an expression.
  let element: [usize, boolean] | null = null;
  // Remaining bytes of a multi-byte whitespace character to skip.
  let skip: usize = 0;
  for (let i = 0; i < string_.length; i++) {
    const character = string_[i];
    if (skip > 0) {
      skip--;
      continue;
    }
    if (element === null) {
      const len = jsWhitespaceLen(cut(string_, i));
      if (len >= 1) {
        skip = len - 1;
        continue;
      }
      if (character === ch("(")) localLevel = (localLevel + 1) | 0;
      element = [i, character === ch("(")];
    } else {
      if (character === 123 || character === 40) localLevel = (localLevel + 1) | 0;
      if (character === 41 || character === 125) localLevel = (localLevel - 1) | 0;
    }
    const x: [usize, boolean] | null = element;
    if (x !== null) {
      const [start, isExpression] = x;
      if (localLevel === 0 && (character === ch(")") || i + 1 === string_.length || startsWithWhiteSpace(cut(string_, i + 1)))) {
        const value = cut(string_, start, i + 1);
        let kind: MediaKind | null = isExpression ? MediaKind.FeatureExpression : null;
        if (isText(value, "not") || isText(value, "only") || isText(value, "and")) kind = MediaKind.Keyword as MediaKind | null;
        const nodes: Pinned<Vec<MediaNode>> | null =
          kind !== null && kind === MediaKind.FeatureExpression ? parseMediaFeature(value) : null;
        result.push([kind, new MediaNode(MediaKind.Unknown, value, nodes)]);
        element = null;
      }
    }
  }
  const end = result.length;
  for (let i = 0; i < end; i++) {
    if (result.room[i][0] !== null) continue;
    if (i > 0) {
      const previousKind = result.room[i - 1][0];
      const previousValue = result.room[i - 1][1].value;
      if (previousKind === MediaKind.FeatureExpression) {
        result.room[i] = [MediaKind.Keyword, result.room[i][1]];
      } else if (isText(previousValue, "not") || isText(previousValue, "only")) {
        result.room[i] = [MediaKind.Type, result.room[i][1]];
      } else if (isText(previousValue, "and")) {
        result.room[i] = [MediaKind.FeatureExpression, result.room[i][1]];
      } else if (previousKind === MediaKind.Type) {
        const at = i + 1;
        let mediaKind: MediaKind;
        if (at >= result.length) {
          mediaKind = MediaKind.FeatureExpression;
        } else {
          if (at < result.length && result.room[at][0] === MediaKind.FeatureExpression) mediaKind = MediaKind.Keyword;
          else mediaKind = MediaKind.FeatureExpression;
        }
        result.room[i] = [mediaKind, result.room[i][1]];
      }
      continue;
    }
    let holds = result.length === 1;
    if (!holds) {
      const mediaKinds = result.all();
      const at = 1 as usize;
      const mediaKind = at < mediaKinds.length ? mediaKinds[at][0] : null;
      holds = mediaKind !== null && (mediaKind === MediaKind.FeatureExpression || mediaKind === MediaKind.Keyword);
    }
    if (holds) {
      result.room[0] = [MediaKind.Type, result.room[0][1]];
    } else {
      const mediaKinds = result.all();
      const at = 2 as usize;
      if ((at < mediaKinds.length ? mediaKinds[at][0] : null) === MediaKind.FeatureExpression) {
        result.room[0] = [MediaKind.Type, result.room[0][1]];
        result.room[1] = [MediaKind.Keyword, result.room[1][1]];
      } else {
        const mediaKinds = result.all();
        const at = 2 as usize;
        if ((at < mediaKinds.length ? mediaKinds[at][0] : null) === MediaKind.Keyword) {
          result.room[0] = [MediaKind.Keyword, result.room[0][1]];
          result.room[1] = [MediaKind.Type, result.room[1][1]];
        } else {
          const mediaKinds = result.all();
          const at = 3 as usize;
          if ((at < mediaKinds.length ? mediaKinds[at][0] : null) === MediaKind.FeatureExpression) {
            result.room[0] = [MediaKind.Keyword, result.room[0][1]];
            result.room[1] = [MediaKind.Type, result.room[1][1]];
            result.room[2] = [MediaKind.Keyword, result.room[2][1]];
          }
        }
      }
    }
  }
  const all = result.all();
  const vec = pinned(new Vec<MediaNode>());
  vec.reserve(all.length);
  for (const item of all) vec.push(new MediaNode(item[0] ?? MediaKind.Unknown, item[1].value, item[1].nodes));
  return vec.moved();
}

/** Prettier's `parseMediaQuery`. An error corresponds to `{ type: "selector-unknown", value: params }`. */
export function parse(string_: Bytes): MediaNode {
  const nodes = pinned(new Vec<MediaNode>());
  let interimIndex: usize = 0;
  let level: i32 = 0;
  // `/^(\s*)url\s*\(/`
  const afterSpaces = trimJsWhitespaceStart(string_);
  const rest = stripPrefix(afterSpaces, "url");
  if (rest !== null) {
    const afterParen = stripPrefix(trimJsWhitespaceStart(rest), "(");
    if (afterParen !== null) {
      let i: usize = string_.length - afterParen.length;
      let parentheses: i32 = 1;
      while (parentheses > 0) {
        if (i >= string_.length) throw new ThrownMediaQueryParseError(true);
        const item = string_[i];
        if (item === ch("(")) parentheses = (parentheses + 1) | 0;
        else if (item === ch(")")) parentheses = (parentheses - 1) | 0;
        i++;
      }
      nodes.push(leaf(MediaKind.Url, trimJsWhitespace(cut(string_, 0, i))));
      interimIndex = i;
    }
  }
  for (let i = interimIndex; i < string_.length; i++) {
    const character = string_[i];
    switch (character) {
      case ch("("):
        level = (level + 1) | 0;
        continue;
      case ch(")"):
        level = (level - 1) | 0;
        continue;
      case ch(","):
        if (level === 0) {
          nodes.push(mediaQuery(cut(string_, interimIndex, i)));
          interimIndex = i + 1;
          continue;
        }
        break;
    }
  }
  nodes.push(mediaQuery(cut(string_, interimIndex)));
  return new MediaNode(MediaKind.QueryList, trimJsWhitespace(string_), nodes);
}

function mediaQuery(string_: Bytes): MediaNode {
  "use inline";
  return new MediaNode(MediaKind.Query, trimJsWhitespace(string_), parseMediaQuery(string_));
}
