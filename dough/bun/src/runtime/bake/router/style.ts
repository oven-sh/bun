"use on demand";
import { utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, endsWithText, isText, startsWithText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { loaderFromString, loaderIsJavascriptLike } from "../../../ast/loader.ts";
import { babyVecIntoBumpSlice } from "../../../bun-alloc/mimalloc-arena.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { indexOfAny, indexOfAnyPos, indexOfCharPos, isNonEmptyField, split } from "../../../bun-core/string/immutable.ts";
import { utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { jsGlobalObjectThrowInvalidArguments } from "../../../jsc/jsglobal-object.ts";
import { jsValueIsCallable, jsValueIsString, jsValueToBunString } from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { basename as pathsBasename, dirnameOrRoot } from "../../../paths/index.ts";
import { ParsedPattern, ParsedPatternKind, type Part, PartKind, errorFrom } from "./pattern.ts";
import type { TinyLog } from "./tiny-log.ts";
import { ThrownRuntimeErrorError } from "../../error.ts";

export const enum Style {
  NextjsPages,
  NextjsAppUi,
  NextjsAppRoutes,
  /** A `CustomFileSystemRouterFunction` (bake.d.ts). Not implemented, so the function is not kept. */
  JavascriptDefined,
}

const STYLE_ERROR_MESSAGE: string = '\'style\' must be either "nextjs-pages", "nextjs-app-ui", "nextjs-app-routes", or a function.';

export function styleFromJs(value: JSValue): Style {
  if (jsValueIsString(value)) {
    const bunString = jsValueToBunString(value);
    const utf82 = bunString.toUtf8();
    const style = stylemapGet(utf8BytesSlice(utf82));
    if (style !== null) return style;
  } else if (jsValueIsCallable(value)) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("'style' as a function is not supported yet"));
  }
  throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(STYLE_ERROR_MESSAGE));
}

const enum UiOrRoutes {
  Ui,
  Routes,
}

const enum NextRoutingConvention {
  App,
  Pages,
}

export function styleParse(self: Style, filePath: Bytes, ext: Bytes, log: Pinned<TinyLog>, allowLayouts: boolean): ParsedPattern | null {
  // The strategy for this should be to collect a list of candidates,
  // then batch-call the javascript handler and collect all results.
  // This will avoid most of the back-and-forth native<->js overhead.
  switch (self) {
    case Style.NextjsPages:
      return styleParseNextjsPages(filePath, ext, log, allowLayouts);
    case Style.NextjsAppUi:
      return styleParseNextjsApp(filePath, ext, log, allowLayouts, UiOrRoutes.Ui);
    case Style.NextjsAppRoutes:
      return styleParseNextjsApp(filePath, ext, log, allowLayouts, UiOrRoutes.Routes);
    default:
      unreachable();
  }
}

/**
 * Implements the pages router parser from Next.js:
 * https://nextjs.org/docs/getting-started/project-structure#pages-routing-conventions
 */
function styleParseNextjsPages(filePathRaw: Bytes, ext: Bytes, log: Pinned<TinyLog>, allowLayouts: boolean): ParsedPattern | null {
  let filePath = filePathRaw.subarray(0, filePathRaw.length - ext.length);
  let kind = ParsedPatternKind.Page;
  if (endsWithText(filePath, "/index")) {
    filePath = filePath.subarray(0, filePath.length - 6);
  } else if (allowLayouts && endsWithText(filePath, "/_layout")) {
    filePath = filePath.subarray(0, filePath.length - 8);
    kind = ParsedPatternKind.Layout;
  }
  if (filePath.length === 0) return new ParsedPattern([], kind);
  const parts = styleParseNextjsLikeRouteSegment(filePathRaw, filePath, log, NextRoutingConvention.Pages);
  return new ParsedPattern(parts, kind);
}

/**
 * Implements the app router parser from Next.js:
 * https://nextjs.org/docs/getting-started/project-structure#app-routing-conventions
 */
function styleParseNextjsApp<EXTRACT extends Exact<UiOrRoutes>>(
  filePathRaw: Bytes,
  ext: Bytes,
  log: Pinned<TinyLog>,
  allowLayouts: boolean,
  extract: EXTRACT,
): ParsedPattern | null {
  const withoutExt = filePathRaw.subarray(0, filePathRaw.length - ext.length);
  const basename = pathsBasename(withoutExt);
  const loader = loaderFromString(ext);
  if (loader === null) return null;
  // TODO: opengraph-image and metadata friends
  if (!loaderIsJavascriptLike(loader)) return null;
  const kind = extract === UiOrRoutes.Ui ? uimapGet(basename) : routesmapGet(basename);
  if (kind === null) return null;
  if (kind === ParsedPatternKind.Layout && !allowLayouts) return null;
  const dirname = dirnameOrRoot(withoutExt);
  if (dirname.length <= 1) return new ParsedPattern([], kind);
  const parts = styleParseNextjsLikeRouteSegment(filePathRaw, dirname, log, NextRoutingConvention.App);
  return new ParsedPattern(parts, kind);
}

const VALUES_ROUTES_MAP: [ParsedPatternKind] = [ParsedPatternKind.Page];
const VALUES_STYLE_MAP: [Style, Style, Style] = [Style.NextjsPages, Style.NextjsAppUi, Style.NextjsAppRoutes];

function routesmapGet(key: Bytes): ParsedPatternKind | null {
  "use inline";
  const all: Lasting<ParsedPatternKind[]> = [VALUES_ROUTES_MAP[0]];
  const at = routesmapKeyIndex(key);
  return at < 1 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function routesmapKeyIndex(key: Bytes): u32 {
  "use inline";
  if (key.length === 5) {
    if (isText(key, "route")) return 0;
    return 0xffffffff;
  }
  return 0xffffffff;
}

function stylemapGet(key: Bytes): Style | null {
  const all: Lasting<Style[]> = [VALUES_STYLE_MAP[0], VALUES_STYLE_MAP[1], VALUES_STYLE_MAP[2]];
  const at = stylemapKeyIndex(key);
  return at < 3 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function stylemapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 12:
      if (isText(key, "nextjs-pages")) return 0;
      return 0xffffffff;
    case 13:
      if (isText(key, "nextjs-app-ui")) return 1;
      return 0xffffffff;
    case 17:
      if (isText(key, "nextjs-app-routes")) return 2;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

function uimapGet(key: Bytes): ParsedPatternKind | null {
  switch (key.length) {
    case 4:
      if (isText(key, "page")) return ParsedPatternKind.Page;
      return null;
    case 5:
      if (isText(key, "error")) return ParsedPatternKind.Extra;
      return null;
    case 6:
      if (isText(key, "layout")) return ParsedPatternKind.Layout;
      return null;
    case 7:
      if (isText(key, "default")) return ParsedPatternKind.Extra;
      if (isText(key, "loading")) return ParsedPatternKind.Extra;
      return null;
    case 8:
      if (isText(key, "template")) return ParsedPatternKind.Extra;
      return null;
    case 9:
      if (isText(key, "not-found")) return ParsedPatternKind.Extra;
      return null;
    default:
      return null;
  }
}

function styleParseNextjsLikeRouteSegment<CONVENTIONS extends Exact<NextRoutingConvention>>(
  rawInput: Bytes,
  routeSegment: Bytes,
  log: Pinned<TinyLog>,
  conventions: CONVENTIONS,
): Lasting<Part[]> {
  let i: usize = 1;
  const parts = pinned(new Vec<Part>());
  const stopChars = conventions === NextRoutingConvention.Pages ? letters("[") : letters("[(@");
  for (;;) {
    const start = indexOfAnyPos(routeSegment, stopChars, i);
    if (start === null) break;
    if (conventions === NextRoutingConvention.Pages || routeSegment[start] === ch("[")) {
      const e = indexOfCharPos(routeSegment, ch("]"), start + 1);
      if (e === null) {
        log.fail('Missing "]" to match this route parameter', start, rawInput.length - start);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      let end: usize = e;
      const isOptional = routeSegment[start + 1] === ch("[");
      const paramContent = routeSegment.subarray(start + 1 + bitOf(isOptional), end);
      let hasEndingDoubleBracket: boolean = false;
      if (end + 1 < routeSegment.length && routeSegment[end + 1] === ch("]")) {
        end++;
        hasEndingDoubleBracket = true;
      }
      const len = end - start + 1;
      const isCatchAll = startsWithText(paramContent, "...");
      const paramName = isCatchAll ? paramContent.subarray(3) : paramContent;
      if (paramName.length === 0) {
        log.fail("Parameter needs a name", start, len);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      if (paramName[0] === ch(".")) {
        log.fail('Parameter name cannot start with "." (use "..." for catch-all)', start, len);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      if (isOptional && !isCatchAll) {
        log.fail(
          `Optional parameters can only be catch-all (change to "[[...${asUtf8(paramName)}]]" or remove extra brackets)`,
          start,
          len,
        );
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      // Potential future proofing
      const badCharIndex = indexOfAny(paramName, letters("?*{}()=:#,"));
      if (badCharIndex !== null) {
        log.fail(`Parameter name cannot contain "${utf8Of(paramName[badCharIndex])}"`, start + badCharIndex, 1);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      if (hasEndingDoubleBracket && !isOptional) {
        log.fail('Extra "]" in route parameter', end, 1);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      if (!hasEndingDoubleBracket && isOptional) {
        log.fail('Missing second "]" to close optional route parameter', end, 1);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      if (routeSegment[start - 1] !== ch("/") || (end + 1 < routeSegment.length && routeSegment[end + 1] !== ch("/"))) {
        log.fail("Parameters must take up the entire file name", start, len);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      if (isCatchAll && routeSegment.length !== end + 1) {
        log.fail("Catch-all parameter must be at the end of a route", start, len);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      const between = routeSegment.subarray(i, start);
      const iterator = split(between, letters("/"));
      for (let part = iterator.next(); part !== null; part = iterator.next()) {
        if (!isNonEmptyField(part)) continue;
        parts.push({ kind: PartKind.Text, value: part });
      }
      parts.push(
        isOptional
          ? { kind: PartKind.CatchAllOptional, value: paramName }
          : isCatchAll
            ? { kind: PartKind.CatchAll, value: paramName }
            : { kind: PartKind.Param, value: paramName },
      );
      i = end + 1;
    } else if (routeSegment[start] === ch("(")) {
      const end = indexOfCharPos(routeSegment, ch(")"), start + 1);
      if (end === null) {
        log.fail('Missing ")" to match this route group', start, rawInput.length - start);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      const len = end - start + 1;
      const groupName = routeSegment.subarray(start + 1, end);
      if (startsWithText(groupName, ".")) {
        log.fail("Bun Bake currently does not support named slots and intercepted routes", start, len);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      if (routeSegment[start - 1] !== ch("/") || (end + 1 < routeSegment.length && routeSegment[end + 1] !== ch("/"))) {
        log.fail("Route group marker must take up the entire file name", start, len);
        throw new ThrownRuntimeErrorError(errorFrom());
      }
      const between = routeSegment.subarray(i, start);
      const iterator = split(between, letters("/"));
      for (let part = iterator.next(); part !== null; part = iterator.next()) {
        if (!isNonEmptyField(part)) continue;
        parts.push({ kind: PartKind.Text, value: part });
      }
      parts.push({ kind: PartKind.Group, value: groupName });
      i = end + 1;
    } else if (routeSegment[start] === ch("@")) {
      const end = indexOfCharPos(routeSegment, ch(")"), start + 1) ?? routeSegment.length;
      const len = end - start + 1;
      log.fail("Bun Bake currently does not support named slots and intercepted routes", start, len);
      throw new ThrownRuntimeErrorError(errorFrom());
    }
  }
  if (i !== routeSegment.length) {
    const iterator = split(routeSegment.subarray(i), letters("/"));
    for (let part = iterator.next(); part !== null; part = iterator.next()) {
      if (!isNonEmptyField(part)) continue;
      parts.push({ kind: PartKind.Text, value: part });
    }
  }
  return babyVecIntoBumpSlice(parts);
}
