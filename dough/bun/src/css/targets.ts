"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isAsciiDigit, isText } from "../../rust/bytes.ts";
import { orNull, unreachable } from "../../rust/core.ts";
import { type Aim, Ptr, aim, aimed } from "../../rust/pointers.ts";
import { ch, copyOver, letters, subarray } from "dough";
import { Target } from "../ast/target.ts";
import { ParseIntError, ThrownParseIntError, parseInt } from "../bun-core/fmt.ts";
import { indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { u16TryFromTryFrom, u16TryFromWide } from "../common/answers.ts";
import { Feature as CssCompatFeature, featureIsCompatible } from "./compat.ts";
import { CrateErrorError, ThrownCrateErrorError } from "./crate-error.ts";
import { VENDOR_PREFIX_NONE, type VendorPrefix } from "./index.ts";
import { type Feature as CssPrefixesFeature, featurePrefixesFor } from "./prefixes.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";

const BROWSER_DEFAULT_TABLE: Lasting<Bytes[]> = [
  letters("es2020"),
  letters("edge88"),
  letters("firefox78"),
  letters("chrome87"),
  letters("safari14"),
];

const CONVERT_FROM_STRING_TABLE: Lasting<Bytes[]> = [letters("chrome110"), letters("edge110"), letters("safari16.4"), letters("opera96")];

class ToChromeOfBrowsers extends Ptr<u32 | null> {
  constructor(private readonly it: Browsers) {
    super();
  }

  get(): u32 | null {
    return this.it.chrome;
  }

  set(x: u32 | null): void {
    this.it.chrome = x;
  }
}

class ToEdgeOfBrowsers extends Ptr<u32 | null> {
  constructor(private readonly it: Browsers) {
    super();
  }

  get(): u32 | null {
    return this.it.edge;
  }

  set(x: u32 | null): void {
    this.it.edge = x;
  }
}

class ToFirefoxOfBrowsers extends Ptr<u32 | null> {
  constructor(private readonly it: Browsers) {
    super();
  }

  get(): u32 | null {
    return this.it.firefox;
  }

  set(x: u32 | null): void {
    this.it.firefox = x;
  }
}

class ToIeOfBrowsers extends Ptr<u32 | null> {
  constructor(private readonly it: Browsers) {
    super();
  }

  get(): u32 | null {
    return this.it.ie;
  }

  set(x: u32 | null): void {
    this.it.ie = x;
  }
}

class ToIosSafOfBrowsers extends Ptr<u32 | null> {
  constructor(private readonly it: Browsers) {
    super();
  }

  get(): u32 | null {
    return this.it.iosSaf;
  }

  set(x: u32 | null): void {
    this.it.iosSaf = x;
  }
}

class ToOperaOfBrowsers extends Ptr<u32 | null> {
  constructor(private readonly it: Browsers) {
    super();
  }

  get(): u32 | null {
    return this.it.opera;
  }

  set(x: u32 | null): void {
    this.it.opera = x;
  }
}

class ToSafariOfBrowsers extends Ptr<u32 | null> {
  constructor(private readonly it: Browsers) {
    super();
  }

  get(): u32 | null {
    return this.it.safari;
  }

  set(x: u32 | null): void {
    this.it.safari = x;
  }
}

/** Target browsers and features to compile. */
export class Targets implements Value {
  constructor(
    /** Browser targets to compile the CSS for. */
    public browsers: Browsers | null,
    /** Features that should always be compiled, even when supported by targets. */
    public include: Features,
    /** Features that should never be compiled, even when unsupported by targets. */
    public exclude: Features,
  ) {}

  copy(): Targets {
    return new Targets(this.browsers === null ? null : this.browsers.copy(), this.include, this.exclude);
  }

  moved(): Targets {
    return new Targets(this.browsers === null ? null : this.browsers.copy(), this.include, this.exclude);
  }

  become(this: Pinned<Targets>, other: Targets): void {
    this.browsers = other.browsers === null ? null : other.browsers.copy();
    this.include = other.include;
    this.exclude = other.exclude;
  }

  static default(): Targets {
    "use inline";
    return new Targets(null, featuresDefault(), featuresDefault());
  }

  /** Set a sane default for bundler */
  static browserDefault(): Targets {
    "use inline";
    // The light-dark() polyfill is invalid where no compiled `color-scheme` covers the element.
    const browsers = BROWSER_DEFAULT.deref().copy();
    return new Targets(browsers, featuresDefault(), FEATURES_LIGHT_DARK);
  }

  /** Set a sane default for bundler */
  static runtimeDefault(): Targets {
    "use inline";
    return new Targets(null, featuresDefault(), featuresDefault());
  }

  static forBundlerTarget(target: Target): Targets {
    if (target === Target.Node || target === Target.Bun) return Targets.runtimeDefault();
    return Targets.browserDefault();
  }

  prefixes(this: Pinned<Targets>, prefix: VendorPrefix, feature: CssPrefixesFeature): VendorPrefix {
    if ((prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE && (this.exclude & FEATURES_VENDOR_PREFIXES) === 0) {
      if ((this.include & FEATURES_VENDOR_PREFIXES) !== 0) return 31;
      const b = this.browsers;
      if (b !== null) {
        const b2 = b.copy();
        return featurePrefixesFor(feature, b2);
      }
      return prefix;
    }
    return prefix;
  }

  shouldCompileLogical(this: Pinned<Targets>, feature: CssCompatFeature): boolean {
    "use inline";
    return this.shouldCompile(feature, FEATURES_LOGICAL_PROPERTIES);
  }

  shouldCompile(this: Pinned<Targets>, feature: CssCompatFeature, flag: Features): boolean {
    "use inline";
    return (this.include & flag) >>> 0 === flag || ((this.exclude & flag) >>> 0 !== flag && !this.isCompatible(feature));
  }

  shouldCompileSame(this: Pinned<Targets>, compatFeature: CssCompatFeature): boolean {
    // PERF: runtime dispatch (a const-generic param
    // would need #[derive(ConstParamTy)] on compat::Feature).
    const targetFeature = featuresFromCompat(compatFeature);
    return this.shouldCompile(compatFeature, targetFeature);
  }

  shouldCompileSelectors(this: Pinned<Targets>): boolean {
    "use inline";
    return (this.include & FEATURES_SELECTORS) !== 0 || ((this.exclude & FEATURES_SELECTORS) === 0 && this.browsers !== null);
  }

  isCompatible(this: Pinned<Targets>, feature: CssCompatFeature): boolean {
    "use inline";
    const targets = this.browsers;
    if (targets !== null) return featureIsCompatible(feature, targets);
    return true;
  }
}

/**
 * Autogenerated by build-prefixes.js
 * Features to explicitly enable or disable.
 */
export type Features = u32;

function mapGet(key: Bytes): Browser | null {
  switch (key.length) {
    case 2:
      if (isText(key, "ie")) return Browser.Ie;
      return null;
    case 3:
      if (isText(key, "ios")) return Browser.IosSaf;
      return null;
    case 4:
      if (isText(key, "edge")) return Browser.Edge;
      if (isText(key, "node")) return Browser.NoMapping;
      return null;
    case 5:
      if (isText(key, "opera")) return Browser.Opera;
      if (isText(key, "rhino")) return Browser.NoMapping;
      return null;
    case 6:
      if (isText(key, "chrome")) return Browser.Chrome;
      if (isText(key, "hermes")) return Browser.NoMapping;
      if (isText(key, "safari")) return Browser.Safari;
      return null;
    case 7:
      if (isText(key, "firefox")) return Browser.Firefox;
      return null;
    default:
      return null;
  }
}

/**
 * Browser versions to compile CSS for.
 *
 * Versions are represented as a single 24-bit integer, with one byte
 * per `major.minor.patch` component.
 *
 * # Example
 *
 * This example represents a target of Safari 13.2.0.
 *
 * ```ignore
 * Browsers {
 *   safari: Some((13 << 16) | (2 << 8)),
 *   ..Browsers::default()
 * }
 * ```
 */
export class Browsers {
  constructor(
    public android: u32 | null,
    public chrome: u32 | null,
    public edge: u32 | null,
    public firefox: u32 | null,
    public ie: u32 | null,
    public iosSaf: u32 | null,
    public opera: u32 | null,
    public safari: u32 | null,
    public samsung: u32 | null,
  ) {}

  copy(): Browsers {
    return new Browsers(this.android, this.chrome, this.edge, this.firefox, this.ie, this.iosSaf, this.opera, this.safari, this.samsung);
  }

  static default(): Browsers {
    "use inline";
    return new Browsers(
      /* android */ null,
      /* chrome */ null,
      /* edge */ null,
      /* firefox */ null,
      /* ie */ null,
      /* iosSaf */ null,
      /* opera */ null,
      /* safari */ null,
      /* samsung */ null,
    );
  }

  /**
   * Ported from here:
   * https://github.com/vitejs/vite/blob/ac329685bba229e1ff43e3d96324f817d48abe48/packages/vite/src/node/plugins/css.ts#L3335
   */
  static convertFromString(esbuildTarget: Lasting<Bytes[]>): Browsers | ThrownCrateErrorError {
    const browsers = Browsers.default();
    for (const str of esbuildTarget) {
      const entriesBuf: Lasting<Bytes[]> = [NOTHING, NOTHING, NOTHING, NOTHING, NOTHING];
      let bytess: Lasting<Bytes[]>;
      block: {
        if (str.length <= 2 || !(str[0] === ch("e") && str[1] === ch("s"))) {
          entriesBuf[0] = str;
          bytess = subarray(entriesBuf, 0, 1);
          break block;
        }
        const numberPart = cut(str, 2);
        // Propagates InvalidCharacter / Overflow. Preserve the tag for
        // error-name snapshot compat (do NOT collapse to UnsupportedCSSTarget).
        let year: u16;
        try {
          year = parseInt(numberPart, 10, u16TryFromTryFrom, u16TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          return new ThrownCrateErrorError(
            e.error === ParseIntError.Overflow ? CrateErrorError.Overflow : CrateErrorError.InvalidCharacter,
          );
        }
        switch (year) {
          case 2015: {
            // https://caniuse.com/?search=es2015
            const group: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
              letters("chrome49"),
              letters("edge13"),
              letters("safari10"),
              letters("firefox44"),
              letters("opera36"),
            ];
            entriesBuf[0] = group[0];
            entriesBuf[1] = group[1];
            entriesBuf[2] = group[2];
            entriesBuf[3] = group[3];
            entriesBuf[4] = group[4];
            bytess = subarray(entriesBuf, 0, 5);
            break block;
          }
          case 2016: {
            // https://caniuse.com/?search=es2016
            const group: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
              letters("chrome50"),
              letters("edge13"),
              letters("safari10"),
              letters("firefox43"),
              letters("opera37"),
            ];
            entriesBuf[0] = group[0];
            entriesBuf[1] = group[1];
            entriesBuf[2] = group[2];
            entriesBuf[3] = group[3];
            entriesBuf[4] = group[4];
            bytess = subarray(entriesBuf, 0, 5);
            break block;
          }
          case 2017: {
            // https://caniuse.com/?search=es2017
            const group: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
              letters("chrome58"),
              letters("edge15"),
              letters("safari11"),
              letters("firefox52"),
              letters("opera45"),
            ];
            entriesBuf[0] = group[0];
            entriesBuf[1] = group[1];
            entriesBuf[2] = group[2];
            entriesBuf[3] = group[3];
            entriesBuf[4] = group[4];
            bytess = subarray(entriesBuf, 0, 5);
            break block;
          }
          case 2018: {
            // https://caniuse.com/?search=es2018
            const group: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
              letters("chrome63"),
              letters("edge79"),
              letters("safari12"),
              letters("firefox58"),
              letters("opera50"),
            ];
            entriesBuf[0] = group[0];
            entriesBuf[1] = group[1];
            entriesBuf[2] = group[2];
            entriesBuf[3] = group[3];
            entriesBuf[4] = group[4];
            bytess = subarray(entriesBuf, 0, 5);
            break block;
          }
          case 2019: {
            // https://caniuse.com/?search=es2019
            const group: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
              letters("chrome73"),
              letters("edge79"),
              letters("safari12.1"),
              letters("firefox64"),
              letters("opera60"),
            ];
            entriesBuf[0] = group[0];
            entriesBuf[1] = group[1];
            entriesBuf[2] = group[2];
            entriesBuf[3] = group[3];
            entriesBuf[4] = group[4];
            bytess = subarray(entriesBuf, 0, 5);
            break block;
          }
          case 2020: {
            // https://caniuse.com/?search=es2020
            const group: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
              letters("chrome80"),
              letters("edge80"),
              letters("safari14.1"),
              letters("firefox80"),
              letters("opera67"),
            ];
            entriesBuf[0] = group[0];
            entriesBuf[1] = group[1];
            entriesBuf[2] = group[2];
            entriesBuf[3] = group[3];
            entriesBuf[4] = group[4];
            bytess = subarray(entriesBuf, 0, 5);
            break block;
          }
          case 2021: {
            // https://caniuse.com/?search=es2021
            const group: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
              letters("chrome85"),
              letters("edge85"),
              letters("safari14.1"),
              letters("firefox80"),
              letters("opera71"),
            ];
            entriesBuf[0] = group[0];
            entriesBuf[1] = group[1];
            entriesBuf[2] = group[2];
            entriesBuf[3] = group[3];
            entriesBuf[4] = group[4];
            bytess = subarray(entriesBuf, 0, 5);
            break block;
          }
          case 2022: {
            // https://caniuse.com/?search=es2022
            const group: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
              letters("chrome94"),
              letters("edge94"),
              letters("safari16.4"),
              letters("firefox93"),
              letters("opera80"),
            ];
            entriesBuf[0] = group[0];
            entriesBuf[1] = group[1];
            entriesBuf[2] = group[2];
            entriesBuf[3] = group[3];
            entriesBuf[4] = group[4];
            bytess = subarray(entriesBuf, 0, 5);
            break block;
          }
          case 2023:
            // https://caniuse.com/?search=es2023
            copyOver(entriesBuf, 0, CONVERT_FROM_STRING_TABLE);
            bytess = subarray(entriesBuf, 0, 4);
            break block;
          default:
            return new ThrownCrateErrorError(CrateErrorError.UnsupportedCSSTarget);
        }
      }
      for (const entry of bytess) {
        if (isText(entry, "esnext")) continue;
        let maybeIdx: usize | null;
        block2: {
          for (let i = 0; i < entry.length; i++) {
            const c = entry[i];
            if (isAsciiDigit(c)) {
              maybeIdx = i;
              break block2;
            }
          }
          maybeIdx = null;
          break block2;
        }
        if (maybeIdx !== null) {
          const browser = mapGet(cut(entry, 0, maybeIdx));
          if (browser === null) continue;
          if (browser === Browser.NoMapping) continue;
          const versionStr: Bytes = cut(entry, maybeIdx);
          const dotIndex = indexOfCharUsize(versionStr, ch(".")) ?? versionStr.length;
          const major: u16 | null = orNull(
            () => parseInt<u16>(cut(versionStr, 0, dotIndex), 10, u16TryFromTryFrom, u16TryFromWide),
            ThrownParseIntError,
          );
          if (major === null) continue;
          let x: [u16, u16];
          let minor: u16;
          if (dotIndex < versionStr.length) {
            try {
              minor = parseInt(cut(versionStr, dotIndex + 1), 10, u16TryFromTryFrom, u16TryFromWide);
            } catch (e) {
              if (!(e instanceof ThrownParseIntError)) throw e;
              minor = 0;
            }
          } else {
            minor = 0;
          }
          x = [major, minor];
          const [major2, minor2] = x;
          const version = ((major2 << 16) | (minor2 << 8)) >>> 0;
          let x2: Aim<u32 | null>;
          switch (browser) {
            case Browser.Chrome:
              x2 = new ToChromeOfBrowsers(browsers);
              break;
            case Browser.Edge:
              x2 = new ToEdgeOfBrowsers(browsers);
              break;
            case Browser.Firefox:
              x2 = new ToFirefoxOfBrowsers(browsers);
              break;
            case Browser.Ie:
              x2 = new ToIeOfBrowsers(browsers);
              break;
            case Browser.IosSaf:
              x2 = new ToIosSafOfBrowsers(browsers);
              break;
            case Browser.Opera:
              x2 = new ToOperaOfBrowsers(browsers);
              break;
            case Browser.Safari:
              x2 = new ToSafariOfBrowsers(browsers);
              break;
            default:
              // No mapping available
              continue;
          }
          if (aimed<u32 | null>(x2) === null || version < aimed<u32 | null>(x2)!) aim<u32 | null>(x2, version);
          continue;
        }
      }
    }
    return browsers.copy();
  }
}

const BROWSER_DEFAULT: Pinned<LazyLock<Browsers, Browsers | null, Browsers>> = new LazyLock<Browsers, Browsers | null, Browsers>(
  null,
  () => {
    let e: ThrownCrateErrorError;
    let result: Browsers;
    tried: {
      failed: {
        const result2 = Browsers.convertFromString(BROWSER_DEFAULT_TABLE);
        if (result2 instanceof ThrownCrateErrorError) {
          e = result2;
          break failed;
        }
        result = result2;
        break tried;
      }
      unreachable();
    }
    return result;
  },
);

const enum Browser {
  Chrome,
  Edge,
  Firefox,
  Ie,
  IosSaf,
  Opera,
  Safari,
  NoMapping,
}

export function featuresDefault(): Features {
  return 0;
}

/**
 * Map a `compat::Feature` enum variant to the same-named `Features` bitflag.
 *
 * The variant is taken at runtime, so the table is
 * hand-written: every `compat::Feature` whose snake_case tag matches a
 * `Features` field gets an arm; any other variant is a programmer error.
 */
function featuresFromCompat(compatFeature: CssCompatFeature): Features {
  // A tag with no matching `Features` field is a programmer error,
  // guarded by a runtime unreachable.
  switch (compatFeature) {
    case CssCompatFeature.Nesting:
      return FEATURES_NESTING;
    case CssCompatFeature.NotSelectorList:
      return FEATURES_NOT_SELECTOR_LIST;
    case CssCompatFeature.DirSelector:
      return FEATURES_DIR_SELECTOR;
    case CssCompatFeature.LangSelectorList:
      return FEATURES_LANG_SELECTOR_LIST;
    case CssCompatFeature.IsSelector:
      return FEATURES_IS_SELECTOR;
    case CssCompatFeature.TextDecorationThicknessPercent:
      return FEATURES_TEXT_DECORATION_THICKNESS_PERCENT;
    case CssCompatFeature.MediaIntervalSyntax:
      return FEATURES_MEDIA_INTERVAL_SYNTAX;
    case CssCompatFeature.MediaRangeSyntax:
      return FEATURES_MEDIA_RANGE_SYNTAX;
    case CssCompatFeature.CustomMediaQueries:
      return FEATURES_CUSTOM_MEDIA_QUERIES;
    case CssCompatFeature.ClampFunction:
      return FEATURES_CLAMP_FUNCTION;
    case CssCompatFeature.ColorFunction:
      return FEATURES_COLOR_FUNCTION;
    case CssCompatFeature.OklabColors:
      return FEATURES_OKLAB_COLORS;
    case CssCompatFeature.LabColors:
      return FEATURES_LAB_COLORS;
    case CssCompatFeature.P3Colors:
      return FEATURES_P3_COLORS;
    case CssCompatFeature.HexAlphaColors:
      return FEATURES_HEX_ALPHA_COLORS;
    case CssCompatFeature.SpaceSeparatedColorNotation:
      return FEATURES_SPACE_SEPARATED_COLOR_NOTATION;
    case CssCompatFeature.FontFamilySystemUi:
      return FEATURES_FONT_FAMILY_SYSTEM_UI;
    case CssCompatFeature.DoublePositionGradients:
      return FEATURES_DOUBLE_POSITION_GRADIENTS;
    case CssCompatFeature.LightDark:
      return FEATURES_LIGHT_DARK;
    default:
      unreachable();
  }
}

const FEATURES_CLAMP_FUNCTION: Features = 1 << 9;
export const FEATURES_COLOR_FUNCTION: Features = 1 << 10;
const FEATURES_CUSTOM_MEDIA_QUERIES: Features = 1 << 8;
const FEATURES_DIR_SELECTOR: Features = 1 << 2;
export const FEATURES_DOUBLE_POSITION_GRADIENTS: Features = 1 << 17;
const FEATURES_FONT_FAMILY_SYSTEM_UI: Features = 1 << 16;
const FEATURES_HEX_ALPHA_COLORS: Features = 1 << 14;
const FEATURES_IS_SELECTOR: Features = 1 << 4;
export const FEATURES_LAB_COLORS: Features = 1 << 12;
const FEATURES_LANG_SELECTOR_LIST: Features = 1 << 3;
const FEATURES_LIGHT_DARK: Features = 1 << 20;
const FEATURES_LOGICAL_PROPERTIES: Features = 1 << 19;
const FEATURES_MEDIA_INTERVAL_SYNTAX: Features = 1 << 6;
const FEATURES_MEDIA_RANGE_SYNTAX: Features = 1 << 7;

export const FEATURES_MEDIA_QUERIES: Features =
  FEATURES_MEDIA_INTERVAL_SYNTAX | FEATURES_MEDIA_RANGE_SYNTAX | FEATURES_CUSTOM_MEDIA_QUERIES;

const FEATURES_NESTING: Features = 1 << 0;
const FEATURES_NOT_SELECTOR_LIST: Features = 1 << 1;
export const FEATURES_OKLAB_COLORS: Features = 1 << 11;
export const FEATURES_P3_COLORS: Features = 1 << 13;

const FEATURES_SELECTORS: Features =
  FEATURES_NESTING | FEATURES_NOT_SELECTOR_LIST | FEATURES_DIR_SELECTOR | FEATURES_LANG_SELECTOR_LIST | FEATURES_IS_SELECTOR;

const FEATURES_SPACE_SEPARATED_COLOR_NOTATION: Features = 1 << 15;
const FEATURES_TEXT_DECORATION_THICKNESS_PERCENT: Features = 1 << 5;
const FEATURES_VENDOR_PREFIXES: Features = 1 << 18;
