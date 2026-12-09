"use on demand";
import { Buf, fourBytes, makeAsciiLowercase, stripPrefix, stripSuffix, twoBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, kept, lower, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, eqIgnoreAsciiCase, shownFloat64 } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { type Aim, aim, givenUp } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { addressOfBytes, ch, latin1, letters } from "dough";
import { EArray, EObject, EString, Null, Rope, SetError, ThrownSetError } from "../ast/e.ts";
import { type Data, DataKind, Expr, booleanIntoDataStore, dataEArrayMut, dataEObject, stringToEquivalentNumberValue } from "../ast/expr.ts";
import type { Property } from "../ast/g.ts";
import { AddErrorOptions, Kind0, LOC_EMPTY, type Loc, Log, Source, locToNullable, sourceFromFile } from "../ast/index.ts";
import { storeRefAsPtr, storeStrEq_267 } from "../ast/nodes.ts";
import { decodeLenient, decodeLenientLen } from "../base64/index.ts";
import { babyVecIntoBumpSlice_U8 } from "../bun-alloc/mimalloc-arena.ts";
import { handleOom2 } from "../bun-core/global.ts";
import { utf8ByteSequenceLength } from "../bun-core/index.ts";
import { Destination, ENABLE_ANSI_COLORS_STDERR, printTintedTo } from "../bun-core/output.ts";
import {
  containsAny,
  containsChar,
  endsWithChar,
  immutableEndsWith,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAnyPos,
  indexOfCharUsize,
  split,
  startsWithChar,
} from "../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd } from "../bun-core/string/immutable/whitespace.ts";
import { stringViewBorrowUtf8 } from "../bun-core/string/index.ts";
import { vecLenU32, vecSlice } from "../collections/vec-ext.ts";
import { ThrownParseError, ThrownSourceTooLarge } from "../common/records.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import {
  Behavior,
  FromExprError,
  type Matcher,
  NodeLinker,
  PnpmMatcher,
  REGISTRY_DEFAULT_URL,
  ThrownFromExprError,
  createMatcher,
} from "../install-types/node-linker.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { alloc, allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { errorWriter, flush } from "../model/core/output.ts";
import {
  BunInstall,
  type Ca,
  CaKind,
  NpmRegistry,
  NpmRegistryMap,
  NpmUrlAuth,
  ToExactOfBunInstall,
  ToHoistOfBunInstall,
  ToHoistPatternOfBunInstall,
  ToIgnoreScriptsOfBunInstall,
  ToLinkWorkspacePackagesOfBunInstall,
  ToProvenanceOfBunInstall,
  ToPublicHoistPatternOfBunInstall,
} from "../options-types/schema.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { parseUtf8Impl } from "../parsers/json.ts";
import { dirnameOrRoot } from "../paths/index.ts";
import { fromPortable } from "../paths/portable.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { ThrownUrlErrorError } from "../url/error.ts";
import { URL } from "../url/index.ts";

const NAMES: [Bytes, Bytes, Bytes, Bytes] = [letters("_authToken"), letters("_auth"), letters("username"), letters("_password")];
const FOLDS_TO_CREDENTIAL_OPTION_TABLE: Lasting<Bytes[]> = [NAMES[0], NAMES[1], NAMES[2], NAMES[3]];

function shouldSkipLine(line: Bytes): boolean {
  "use inline";
  const line2 = trimJsWhitespace(line);
  return line2.length === 0 || line2[0] === ch(";") || line2[0] === ch("#");
}

function isQuoted(val: Bytes): boolean {
  "use inline";
  return (startsWithChar(val, ch('"')) && endsWithChar(val, ch('"'))) || (startsWithChar(val, ch("'")) && endsWithChar(val, ch("'")));
}

function nextDot(key: Bytes): usize | null {
  return indexOfCharUsize(key, ch("."));
}

/** Index of the first `;` or `#` that a backslash does not escape. */
function inlineCommentStart(val: Bytes): usize | null {
  let from: usize = 0;
  for (;;) {
    const at = indexOfAnyPos(val, letters("\\;#"), from);
    if (at === null) break;
    if (val[at] !== ch("\\")) return at;
    from = at + 2;
  }
  return null;
}

function configOptFromStr(s: string): ConfigOpt {
  if (s === "_auth") return ConfigOpt._Auth;
  if (s === "_authToken") return ConfigOpt._AuthToken;
  if (s === "username") return ConfigOpt.Username;
  if (s === "_password") return ConfigOpt._Password;
  if (s === "email") return ConfigOpt.Email;
  if (s === "certfile") return ConfigOpt.Certfile;
  if (s === "keyfile") return ConfigOpt.Keyfile;
  throw new ThrownParseError(true);
}

function FromFrom(configOpt: ConfigOpt): string {
  switch (configOpt) {
    case ConfigOpt._Auth:
      return "_auth";
    case ConfigOpt._AuthToken:
      return "_authToken";
    case ConfigOpt.Username:
      return "username";
    case ConfigOpt._Password:
      return "_password";
    case ConfigOpt.Email:
      return "email";
    case ConfigOpt.Certfile:
      return "certfile";
    default:
      return "keyfile";
  }
}

const enum ConfigOpt {
  /** usually `${username}:${password}` encoded in base64, but sent verbatim */
  _Auth,
  /** authentication string */
  _AuthToken,
  Username,
  /** this is encoded as base64 in .npmrc */
  _Password,
  Email,
  /** path to certificate file */
  Certfile,
  /** path to key file */
  Keyfile,
}

/** One `//<key>:<opt>=<value>` line. The lines of every `.npmrc` go into one list, as npm collapses its files into one map. */
class ConfigItem implements Value {
  constructor(
    /**
     * The text between `//` and `:<opt>=`, after `normalizeKey`. From then on it's compared byte
     * for byte.
     */
    public registryUrl: Bytes,
    public optname: ConfigOpt,
    public value: Bytes,
    public loc: Loc,
    /** The index of the file that `loadNpmrcConfig` parsed this from. Used for diagnostics. */
    public sourceIdx: u32,
  ) {}

  moved(): ConfigItem {
    return new ConfigItem(this.registryUrl, this.optname, this.value, this.loc, this.sourceIdx);
  }

  become(this: Pinned<ConfigItem>, other: ConfigItem): void {
    this.registryUrl = other.registryUrl;
    this.optname = other.optname;
    this.value = other.value;
    this.loc = other.loc;
    this.sourceIdx = other.sourceIdx;
  }
}

const VALUES_NODE_LINKER_MAP: [NodeLinker, NodeLinker, NodeLinker, NodeLinker] = [
  NodeLinker.Isolated,
  NodeLinker.Hoisted,
  NodeLinker.Isolated,
  NodeLinker.Hoisted,
];

function nodelinkermapGet(key: Bytes): NodeLinker | null {
  const all: Lasting<NodeLinker[]> = [
    VALUES_NODE_LINKER_MAP[0],
    VALUES_NODE_LINKER_MAP[1],
    VALUES_NODE_LINKER_MAP[2],
    VALUES_NODE_LINKER_MAP[3],
  ];
  const at = nodelinkermapKeyIndex(key);
  return at < 4 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function nodelinkermapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 4:
      if (isText(key, "pnpm")) return 0;
      return 0xffffffff;
    case 7:
      if (isText(key, "hoisted")) return 3;
      return 0xffffffff;
    case 8:
      if (isText(key, "isolated")) return 2;
      return 0xffffffff;
    case 12:
      if (isText(key, "node-modules")) return 1;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

/**
 * Hard cap on dot-separated segments in a section-header rope. The rope is
 * consumed by `E.Object.getOrPutObject`, which recurses once per
 * `rope.next` link, so an unbounded header overflows the stack. Past the
 * cap the remainder of the header (dots included) becomes the final
 * segment.
 */
const MAX_SECTION_ROPE_SEGMENTS: usize = 0x200;

export class Parser implements Value {
  constructor(
    public source: Pinned<Source>,
    readonly src: Bytes,
    readonly out: Expr,
    readonly env: Pinned<Loader>,
  ) {}

  static init(source: Pinned<Source>, env: Pinned<Loader>): Parser {
    const src = cowDeref_U8s(source.contents);
    const out = Expr.init(EObject.default2(), LOC_EMPTY, ownIntoDataStore);
    return new Parser(source, src, out, env);
  }

  parse(this: Pinned<Parser>): void {
    const { src, env } = this;
    const sourcePath = this.source.path.text;
    const iter = split(src, letters("\n"));
    // `StoreRef` is the arena-backed handle `ExprData` already stores;
    // it is `Copy`, so keeping the root and the current-section head as
    // separate values is a split borrow, not an alias.
    const root = dataEObject(this.out.data)!;
    let head = root;
    let skipUntilNextSection: boolean = false;
    for (let line_ = iter.next(); line_ !== null; line_ = iter.next()) {
      const line = line_.length !== 0 && line_[line_.length - 1] === 13 ? cut(line_, 0, line_.length - 1) : line_;
      if (shouldSkipLine(line)) continue;
      // Section
      // [foo]
      if (line[0] === ch("[")) {
        let treatAsKey: boolean = false;
        block: {
          skipUntilNextSection = false;
          const closeBracketIdx = indexOfCharUsize(line, ch("]"));
          if (closeBracketIdx === null) break block;
          // Make sure the rest is just whitespace
          if (trimJsWhitespace(cut(line, closeBracketIdx + 1)).length !== 0) {
            treatAsKey = true;
            // Skip the whole line: treat_as_key stays false and
            // we fall through to `continue` below.
            break block;
          }
          const lineOffset = addressOfBytes(line) - addressOfBytes(src);
          const offset = (lineOffset + 1) | 0;
          const section = prepareResultIntoSection(
            Parser.prepareStr(env, sourcePath, Usage.Section, cut(line, 1, closeBracketIdx), offset),
          );
          let parentObject: Expr | ThrownSetError;
          try {
            parentObject = storeRefAsPtr<EObject>(root)!.getOrPutObject(section);
          } catch (e) {
            if (!(e instanceof ThrownSetError)) throw e;
            parentObject = e;
          }
          if (parentObject instanceof ThrownSetError) {
            if (parentObject instanceof ThrownSetError && parentObject.error === SetError.OutOfMemory) givenUp();
            // We're in here if key exists but it is not an object
            //
            // This is possible if someone did:
            //
            // ```ini
            // foo = 'bar'
            //
            // [foo]
            // hello = 420
            // ```
            //
            // In the above case, `this.out[section]` would be a string.
            // So what should we do in that case?
            //
            // npm/ini's will chug along happily trying to assign keys to the string.
            //
            // In JS assigning keys to string does nothing.
            //
            // Technically, this would have an effect if the value was an array:
            //
            // ```ini
            // foo[] = 0
            // foo[] = 1
            //
            // [foo]
            // 0 = 420
            // ```
            //
            // This would result in `foo` being `[420, 1]`.
            //
            // To be honest this is kind of crazy behavior so we're just going to skip this for now.
            skipUntilNextSection = true;
            break block;
          }
          head = dataEObject(parentObject.data)!;
          break block;
        }
        if (!treatAsKey) continue;
      }
      if (skipUntilNextSection) continue;
      // Otherwise it's a key val here
      const lineOffset = addressOfBytes(line) - addressOfBytes(src);
      const maybeEqSignIdx = indexOfCharUsize(line, ch("="));
      const keyRaw = prepareResultIntoKey(
        Parser.prepareStr(env, sourcePath, Usage.Key, cut(line, 0, maybeEqSignIdx ?? line.length), lineOffset),
      );
      const isArray = keyRaw.length > 2 && immutableEndsWith(keyRaw, letters("[]"));
      const key = isArray && immutableEndsWith(keyRaw, letters("[]")) ? cut(keyRaw, 0, keyRaw.length - 2) : keyRaw;
      if (isText(key, "__proto__")) continue;
      let valueRaw: Expr;
      if (maybeEqSignIdx !== null) {
        if (maybeEqSignIdx + 1 < line.length) {
          valueRaw = prepareResultIntoValue(
            Parser.prepareStr(env, sourcePath, Usage.Value, cut(line, maybeEqSignIdx + 1), (((lineOffset + maybeEqSignIdx) | 0) + 1) | 0),
          );
        } else {
          valueRaw = Expr.init(pinned(EString.init(NOTHING)), LOC_EMPTY, ownIntoDataStore);
        }
      } else {
        valueRaw = Expr.init<boolean>(true, LOC_EMPTY, booleanIntoDataStore);
      }
      const data = valueRaw.data;
      let value: Expr;
      if (data.kind === DataKind.EString) {
        const s = data.value;
        if (storeStrEq_267(storeRefAsPtr<Pinned<EString>>(s)!.data, letters("true"))) {
          value = Expr.init<boolean>(true, LOC_EMPTY, booleanIntoDataStore);
        } else if (storeStrEq_267(storeRefAsPtr<Pinned<EString>>(s)!.data, letters("false"))) {
          value = Expr.init<boolean>(false, LOC_EMPTY, booleanIntoDataStore);
        } else if (storeStrEq_267(storeRefAsPtr<Pinned<EString>>(s)!.data, letters("null"))) {
          value = Expr.init(new Null(), LOC_EMPTY, ownIntoDataStore);
        } else {
          value = valueRaw;
        }
      } else {
        value = valueRaw;
      }
      if (isArray) {
        const val = storeRefAsPtr<EObject>(head)!.get(key);
        if (val !== null) {
          if (val.data.kind !== DataKind.EArray) {
            const arr = EArray.default();
            arr.push(val);
            storeRefAsPtr<EObject>(head)!.put(key, Expr.init(arr, LOC_EMPTY, ownIntoDataStore));
          }
        } else {
          storeRefAsPtr<EObject>(head)!.put(key, Expr.init(EArray.default(), LOC_EMPTY, ownIntoDataStore));
        }
      }
      // safeguard against resetting a previously defined
      // array by accidentally forgetting the brackets
      let wasAlreadyArray: boolean = false;
      const val = storeRefAsPtr<EObject>(head)!.get(key);
      if (val !== null) {
        let val2 = val;
        if (val2.data.kind === DataKind.EArray) {
          wasAlreadyArray = true;
          const ref = new Ref<Data>(val2.data);
          const result = dataEArrayMut(ref);
          val2 = val2.withData(ref.value);
          result!.push(value);
          storeRefAsPtr<EObject>(head)!.put(key, val2);
        }
      }
      if (!wasAlreadyArray) storeRefAsPtr<EObject>(head)!.put(key, value);
    }
  }

  static prepareStr(env: Pinned<Loader>, sourcePath: Bytes, usage: Usage, val_: Bytes, offset_: i32): PrepareResult {
    let offset: i32 = offset_;
    let val: Bytes = trimJsWhitespace(val_);
    if (isQuoted(val)) {
      // remove single quotes before calling JSON.parse
      if (val.length !== 0 && val[0] === ch("'")) {
        val = val.length > 1 ? cut(val, 1, val.length - 1) : cut(val, 1);
        offset = (offset + 1) | 0;
      }
      // JSON.parse("") would throw; json::parse_utf8 returns an empty object.
      if (val.length !== 0) {
        // `parseUtf8Impl` returns the T2
        // value-subset `Expr`; lift it into the T4
        // `Expr` (via the `From` impl in
        // `expr`) so the rest of this body works
        // against a single `ExprData`.
        const src = pinned(Source.initPathString(sourcePath, val));
        const log = Log.init();
        // Try to parse it and if it fails will just treat it as a string
        const jsonVal = parseUtf8Impl(src, log, true);
        if (jsonVal instanceof ThrownParsersErrorError) {
          // JSON parse failed (e.g., single-quoted string like '${VAR}')
          // Still need to expand env vars in the content
          if (usage === Usage.Value) {
            const expanded = Parser.expandEnvVars(env, val);
            return { kind: PrepareResultKind.Value, value: Expr.init(pinned(EString.init(expanded)), offset, ownIntoDataStore) };
          }
        } else {
          const data = jsonVal.data;
          if (data.kind === DataKind.EString) {
            const str_ = storeRefAsPtr<Pinned<EString>>(data.value)!.string();
            // Expand env vars in the JSON-parsed string
            const expanded: Bytes = usage === Usage.Value ? Parser.expandEnvVars(env, str_) : str_;
            if (usage === Usage.Value) {
              return { kind: PrepareResultKind.Value, value: Expr.init(pinned(EString.init(expanded)), offset, ownIntoDataStore) };
            }
            if (usage === Usage.Section) return { kind: PrepareResultKind.Section, value: Parser.strToRope(expanded) };
            return { kind: PrepareResultKind.Key, value: expanded };
          }
          if (usage === Usage.Value) {
            // The parsed Expr is returned as-is, preserving
            // `E.Array`/`E.Object` tags so downstream `.eArray`/
            // `.eObject` checks (e.g. loadNpmrc
            // `ca`/`omit`/`include`) fire. `jsonVal` was lifted to T4
            // at the parse site above.
            return { kind: PrepareResultKind.Value, value: new Expr(offset, jsonVal.data) };
          }
          // unfortunately, we need to match npm/ini behavior here,
          // which requires us to turn these into a string,
          // same behavior as doing this:
          // ```
          // let foo = {}
          // const json_val = { hi: 'hello' }
          // foo[json_val] = 'nice'
          // ```
          if (jsonVal.data.kind === DataKind.EObject) {
            if (usage === Usage.Section) {
              return { kind: PrepareResultKind.Section, value: Parser.singleStrRope(letters("[Object object]")) };
            }
            return { kind: PrepareResultKind.Key, value: letters("[Object object]") };
          }
          const s = displayed(new ToStringFormatter(jsonVal.data));
          // Cold
          // npm-quirk path (JSON array/number used as a section
          // header or key); format to a temp `String` then copy
          // into the arena.
          const str_ = allocSliceCopy2(bytesNear(s));
          if (usage === Usage.Section) return { kind: PrepareResultKind.Section, value: Parser.singleStrRope(str_) };
          return { kind: PrepareResultKind.Key, value: str_ };
        }
      }
    } else {
      // walk the val to find the first non-escaped comment character (; or #)
      let didAnyEscape: boolean = false;
      let esc: boolean = false;
      let commentCut: boolean = false;
      const unesc = pinned(new Buf(STACK_BUF_SIZE));
      // RopeT is *Rope when usage==Section, else unit. In Rust we just
      // keep an Option<&mut Rope> and ignore it for non-section usages.
      let rope: Pinned<Rope> | null = null as Pinned<Rope> | null;
      let ropeParts: usize = 0;
      let i: usize = 0;
      outer: while (i < val.length) {
        const c = val[i];
        if (esc) {
          switch (c) {
            case ch("\\"):
              unesc.push(ch("\\"));
              break;
            case ch(";"):
            case ch("#"):
            case ch("$"):
              unesc.push(c);
              break;
            case ch("."):
              if (usage === Usage.Section) unesc.push(ch("."));
              else unesc.addShort(0x2e5cn, 2);
              break;
            default:
              switch (utf8ByteSequenceLength(c)) {
                case 0:
                case 1:
                  unesc.add(twoBytes(ch("\\"), c));
                  break;
                case 2:
                  if (val.length - i >= 2) {
                    unesc.pushAll(ch("\\"), c, val[i + 1]);
                    i++;
                  } else {
                    unesc.add(twoBytes(ch("\\"), c));
                  }
                  break;
                case 3:
                  if (val.length - i >= 3) {
                    unesc.add(fourBytes(ch("\\"), c, val[i + 1], val[i + 2]));
                    i += 2;
                  } else {
                    unesc.push(ch("\\"));
                    unesc.add(cut(val, i));
                    i = val.length - 1;
                  }
                  break;
                case 4:
                  if (val.length - i >= 4) {
                    unesc.pushAll(ch("\\"), c, val[i + 1], val[i + 2], val[i + 3]);
                    i += 3;
                  } else {
                    unesc.push(ch("\\"));
                    unesc.add(cut(val, i));
                    i = val.length - 1;
                  }
                  break;
                default:
                  unreachable();
              }
          }
          esc = false;
        } else {
          switch (c) {
            case ch("$"):
              if (usage === Usage.Value) {
                // npm cuts the comment before it expands `${VAR}`, so the trim never touches the variable's own whitespace.
                if (!commentCut) {
                  commentCut = true;
                  const at = inlineCommentStart(cut(val, i));
                  if (at !== null) val = trimJsWhitespaceEnd(cut(val, 0, i + at));
                }
                const newI = Parser.parseEnvSubstitution(env, val, i, i, 0, unesc);
                if (newI !== null) {
                  // set to true so we heap alloc
                  didAnyEscape = true;
                  i = newI;
                  i++;
                  continue;
                }
              }
              unesc.push(ch("$"));
              break;
            case ch(";"):
            case ch("#"): {
              // the rest of the line is a comment (ini `unsafe()`)
              const kept = trimJsWhitespaceEnd(unesc.bytes()).length;
              unesc.truncate(kept);
              didAnyEscape = true;
              break outer;
            }
            case ch("\\"):
              esc = true;
              didAnyEscape = true;
              break;
            case ch("."):
              if (usage === Usage.Section && ropeParts < MAX_SECTION_ROPE_SEGMENTS) {
                const ref = new Ref<Pinned<Rope> | null>(rope);
                Parser.commitRopePart(unesc, ref);
                rope = ref.value;
                ropeParts++;
              } else {
                unesc.push(ch("."));
              }
              break;
            default:
              switch (utf8ByteSequenceLength(c)) {
                case 0:
                case 1:
                  unesc.push(c);
                  break;
                case 2:
                  if (val.length - i >= 2) {
                    unesc.add(twoBytes(c, val[i + 1]));
                    i++;
                  } else {
                    unesc.push(c);
                  }
                  break;
                case 3:
                  if (val.length - i >= 3) {
                    unesc.pushAll(c, val[i + 1], val[i + 2]);
                    i += 2;
                  } else {
                    unesc.add(cut(val, i));
                    i = val.length - 1;
                  }
                  break;
                case 4:
                  if (val.length - i >= 4) {
                    unesc.add(fourBytes(c, val[i + 1], val[i + 2], val[i + 3]));
                    i += 3;
                  } else {
                    unesc.add(cut(val, i));
                    i = val.length - 1;
                  }
                  break;
                default:
                  unreachable();
              }
          }
        }
        i++;
      }
      if (esc) unesc.push(ch("\\"));
      switch (usage) {
        case Usage.Section: {
          const ref = new Ref<Pinned<Rope> | null>(rope);
          Parser.commitRopePart(unesc, ref);
          rope = ref.value;
          return { kind: PrepareResultKind.Section, value: rope! };
        }
        case Usage.Value:
          if (!didAnyEscape) {
            return { kind: PrepareResultKind.Value, value: Expr.init(pinned(EString.init(val)), offset, ownIntoDataStore) };
          }
          if (unesc.length <= STACK_BUF_SIZE) {
            return {
              kind: PrepareResultKind.Value,
              value: Expr.init(pinned(EString.init(allocSliceCopy2(unesc.bytes()))), offset, ownIntoDataStore),
            };
          }
          return {
            kind: PrepareResultKind.Value,
            value: Expr.init(pinned(EString.init(babyVecIntoBumpSlice_U8(unesc))), offset, ownIntoDataStore),
          };
        default: {
          const thestr = !didAnyEscape
            ? allocSliceCopy2(val)
            : unesc.length <= STACK_BUF_SIZE
              ? allocSliceCopy2(unesc.bytes())
              : babyVecIntoBumpSlice_U8(unesc);
          return { kind: PrepareResultKind.Key, value: thestr };
        }
      }
    }
    // fallthrough from `break 'out` above
    if (usage === Usage.Value) {
      return { kind: PrepareResultKind.Value, value: Expr.init(pinned(EString.init(val)), offset, ownIntoDataStore) };
    }
    if (usage === Usage.Key) {
      // `val` is a subslice of `val_: &'a [u8]`; return the borrow
      // directly.
      return { kind: PrepareResultKind.Key, value: val };
    }
    return { kind: PrepareResultKind.Section, value: Parser.strToRope(val) };
  }

  /**
   * Expands ${VAR} and ${VAR?} environment variable substitutions in a string.
   * Used for quoted values after JSON parsing has already handled escape sequences.
   *
   * Behavior (same as unquoted):
   * - ${VAR} - if VAR is undefined, leave as "${VAR}" (no expansion)
   * - ${VAR?} - if VAR is undefined, expand to empty string
   * - Backslash escaping is already handled by JSON parsing
   */
  static expandEnvVars(env: Pinned<Loader>, val: Bytes): Bytes {
    // Quick check if there are any env vars to expand
    // Nothing to expand: return the borrow directly.
    if (indexOf(val, letters("${")) === null) return val;
    const babyVec = pinned(new Buf(val.length));
    let i: usize = 0;
    while (i < val.length) {
      if (val[i] === ch("$") && i + 2 < val.length && val[i + 1] === ch("{")) {
        // Find the closing brace
        let j: usize = i + 2;
        let depth: usize = 1;
        while (j < val.length && depth > 0) {
          if (val[j] === ch("{")) depth++;
          else if (val[j] === ch("}")) depth--;
          if (depth > 0) j++;
        }
        if (depth === 0) {
          const envVarRaw = cut(val, i + 2, j);
          const optional = envVarRaw.length !== 0 && envVarRaw[envVarRaw.length - 1] === ch("?");
          const envVar = optional ? cut(envVarRaw, 0, envVarRaw.length - 1) : envVarRaw;
          const expanded = env.get(envVar);
          if (expanded !== null) {
            babyVec.add(expanded);
          } else if (!optional) {
            // Not found and not optional: leave as-is
            babyVec.add(cut(val, i, j + 1));
          }
          // If optional and not found: expand to empty string (append nothing)
          i = j + 1;
          continue;
        }
      }
      babyVec.push(val[i]);
      i++;
    }
    return babyVecIntoBumpSlice_U8(babyVec);
  }

  /**
   * Returns index to skip or null if not an env substitution
   * Invariants:
   * - `i` must be an index into `val` that points to a '$' char
   *
   * npm/ini uses a regex pattern that will select the inner most ${...}
   * Supports ${VAR} and ${VAR?} syntax:
   * - ${VAR} - if undefined, returns null (leaves as-is)
   * - ${VAR?} - if undefined, expands to empty string
   */
  static parseEnvSubstitution(env: Pinned<Loader>, val: Bytes, start: usize, i: usize, depth: usize, unesc: Pinned<Buf>): usize | null {
    if (depth >= MAX_ENV_SUBSTITUTION_DEPTH) return null;
    let esc: boolean = false;
    if (i + 2 < val.length && val[i + 1] === ch("{")) {
      let foundClosing: boolean = false;
      let j: usize = i + 2;
      outer: while (j < val.length) {
        switch (val[j]) {
          case ch("\\"):
            esc = !esc;
            break;
          case ch("$"):
            if (!esc) return Parser.parseEnvSubstitution(env, val, start, j, depth + 1, unesc);
            break;
          case ch("{"):
            if (!esc) return null;
            break;
          case ch("}"):
            if (!esc) {
              foundClosing = true;
              break outer;
            }
            break;
        }
        j++;
      }
      if (!foundClosing) return null;
      if (start !== i) {
        const missed = cut(val, start, i);
        unesc.add(missed);
      }
      const envVarRaw = cut(val, i + 2, j);
      const optional = envVarRaw.length !== 0 && envVarRaw[envVarRaw.length - 1] === ch("?");
      const envVar = optional ? cut(envVarRaw, 0, envVarRaw.length - 1) : envVarRaw;
      // https://github.com/npm/cli/blob/534ad7789e5c61f579f44d782bdd18ea3ff1ee20/workspaces/config/lib/env-replace.js#L6
      const expanded = env.get(envVar);
      if (expanded !== null) {
        unesc.add(expanded);
      } else if (!optional) {
        // Not found and not optional: return null to leave as-is
        return null;
      }
      // If optional and not found: expand to empty string (append nothing)
      return j;
    }
    return null;
  }

  static singleStrRope(str_: Bytes): Pinned<Rope> {
    "use inline";
    const rope = alloc<Pinned<Rope>>(new Rope(Expr.init(pinned(EString.init(str_)), LOC_EMPTY, ownIntoDataStore), null));
    return rope;
  }

  static commitRopePart(unesc: Pinned<Buf>, existingRope: Ref<Pinned<Rope> | null>): void {
    const slice = allocSliceCopy2(unesc.bytes());
    const expr = Expr.init(pinned(EString.init(slice)), LOC_EMPTY, ownIntoDataStore);
    const rope = existingRope.value;
    if (rope !== null) rope.append(expr);
    else existingRope.value = alloc<Pinned<Rope>>(new Rope(expr, null));
    unesc.length = 0;
  }

  static strToRope(key: Bytes): Pinned<Rope> {
    const dotIdx = nextDot(key);
    if (dotIdx === null) {
      const rope = alloc<Pinned<Rope>>(new Rope(Expr.init(pinned(EString.init(key)), LOC_EMPTY, ownIntoDataStore), null));
      return rope;
    }
    let dotIdx2: usize = dotIdx;
    const ropeHead = alloc<Pinned<Rope>>(
      new Rope(Expr.init(pinned(EString.init(cut(key, 0, dotIdx2))), LOC_EMPTY, ownIntoDataStore), null),
    );
    let segments: usize = 1;
    while (dotIdx2 + 1 < key.length) {
      const n = nextDot(cut(key, dotIdx2 + 1));
      if (!(n !== null && segments < MAX_SECTION_ROPE_SEGMENTS)) {
        const rest = cut(key, dotIdx2 + 1);
        ropeHead.append(Expr.init(pinned(EString.init(rest)), LOC_EMPTY, ownIntoDataStore));
        break;
      }
      const nextDotIdx: usize = dotIdx2 + 1 + n;
      ropeHead.append(Expr.init(pinned(EString.init(cut(key, dotIdx2 + 1, nextDotIdx))), LOC_EMPTY, ownIntoDataStore));
      segments++;
      dotIdx2 = nextDotIdx;
    }
    return ropeHead;
  }
}

const enum Usage {
  Section,
  Key,
  Value,
}

const enum PrepareResultKind {
  Value,
  Section,
  Key,
}
type PrepareResult =
  | { readonly kind: PrepareResultKind.Value; readonly value: Expr }
  | { readonly kind: PrepareResultKind.Section; readonly value: Pinned<Rope> }
  | { readonly kind: PrepareResultKind.Key; readonly value: Bytes };

const STACK_BUF_SIZE: usize = 0x400;
const MAX_ENV_SUBSTITUTION_DEPTH: usize = 32;

function prepareResultIntoKey(self: PrepareResult): Bytes {
  "use inline";
  if (self.kind === PrepareResultKind.Key) return self.value;
  unreachable();
}

function prepareResultIntoSection(self: PrepareResult): Pinned<Rope> {
  "use inline";
  if (self.kind === PrepareResultKind.Section) return self.value;
  unreachable();
}

function prepareResultIntoValue(self: PrepareResult): Expr {
  "use inline";
  if (self.kind === PrepareResultKind.Value) return self.value;
  unreachable();
}

class ToStringFormatter implements Value {
  constructor(readonly d: Data) {}

  fmt(writer: Formatter): true | null {
    const other = this.d;
    switch (other.kind) {
      case DataKind.EArray: {
        const arr = other.value;
        const items = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items);
        const last = Math.max(items.length - 1, 0);
        for (let i = 0; i < items.length; i++) {
          const e = items[i];
          const isLast = i === last;
          writer.add(`${displayed(new ToStringFormatter(e.data))}${isLast ? "" : ","}`);
        }
        return true;
      }
      case DataKind.EObject:
        writer.add("[Object object]");
        return true;
      case DataKind.EBoolean:
        writer.add(other.value ? "true" : "false");
        return true;
      case DataKind.ENumber:
        writer.add(shownFloat64(other.value, null));
        return true;
      case DataKind.EString:
        writer.add(asUtf8(storeRefAsPtr<Pinned<EString>>(other.value)!.data));
        return true;
      case DataKind.ENull:
        writer.add("null");
        return true;
      default:
        return true;
    }
  }
}

/** `word` spells a credential option once case, `_` and `-` are ignored. */
function foldsToCredentialOption(word: Bytes): boolean {
  const folded = pinned(new Buf());
  for (const item of word) {
    if (!(item !== ch("_") && item !== ch("-"))) continue;
    folded.push(lower(item));
  }
  if (folded.length === 0) return false;
  let found: boolean = false;
  for (const item of FOLDS_TO_CREDENTIAL_OPTION_TABLE) {
    const buf = pinned(new Buf());
    for (const item2 of item) {
      if (!(item2 !== ch("_") && item2 !== ch("-"))) continue;
      buf.push(lower(item2));
    }
    if (isSame(buf.bytes(), folded.bytes())) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * npm's `nerfDart`: removes the scheme, lowercases the host, and drops the port if it's the
 * default for a scheme that was written out.
 */
function normalizeKey(raw: Bytes): Bytes {
  let defaultPort: Bytes | null;
  let rest: Bytes;
  if (raw.length >= 8 && eqIgnoreAsciiCase(cut(raw, 0, 8), letters("https://"))) {
    defaultPort = letters("443");
    rest = cut(raw, 8);
  } else if (raw.length >= 7 && eqIgnoreAsciiCase(cut(raw, 0, 7), letters("http://"))) {
    defaultPort = letters("80");
    rest = cut(raw, 7);
  } else {
    defaultPort = null;
    rest = raw;
  }
  const hostEnd = indexOfCharUsize(rest, ch("/")) ?? rest.length;
  const key = pinned(Buf.of(rest));
  makeAsciiLowercase(cut(key.room, 0, hostEnd));
  // In a bracketed IPv6 authority only a colon after `]` introduces a port.
  if (defaultPort !== null) {
    const colon = immutableLastIndexOfChar(cut(key.room, 0, hostEnd), ch(":"));
    if (colon !== null) {
      const isPort = key.room[0] !== ch("[") || (colon > 0 && key.room[colon - 1] === ch("]"));
      if (isPort && isSame(cut(key.room, colon + 1, hostEnd), defaultPort)) key.cut(colon, hostEnd);
    }
  }
  return key.bytes();
}

/** npm's Boolean coercion (`@npmcli/config` parse-field, then nopt `validateBoolean`). */
export function npmrcBool(expr: Expr): boolean | null {
  const data = expr.data;
  switch (data.kind) {
    case DataKind.EBoolean:
      return data.value;
    case DataKind.ENull:
      return false;
    case DataKind.ENumber: {
      // ini parses a single-quoted value as JSON, so `'1'` is a number and `'{}'` is an
      // object.
      const exprNumber = expr.asNumber();
      return exprNumber !== null ? exprNumber !== 0 : null;
    }
    case DataKind.EObject:
      return true;
    case DataKind.EString: {
      const utf8StringLiteral = expr.asUtf8StringLiteral();
      if (utf8StringLiteral === null) return null;
      return npmConfigBool(utf8StringLiteral);
    }
    default:
      return null;
  }
}

/** `npmrcBool` of a string, which is all `npm_config_<key>` in the environment can hold. */
export function npmConfigBool(value: Bytes): boolean {
  const str = trimJsWhitespace(value);
  if (str.length === 0) return true;
  if (isText(str, "false") || isText(str, "null") || isText(str, "undefined")) return false;
  // Like nopt: a numeric string is `!!Number(value)`, and any other string is true.
  return stringToEquivalentNumberValue(str) !== 0;
}

/** Where the warnings and errors of a `.npmrc` go. */
export const enum NpmrcDiagnostics {
  Print,
  /** For runtime auto-install, where stderr belongs to the script. */
  Discard,
}

/**
 * Reads every `.npmrc` into `install`; `bunfig` only tells the diagnostics which registries exist.
 * Like npm, skips a file that can't be read.
 */
export function loadNpmrcConfig(
  install: Pinned<BunInstall>,
  bunfig: Pinned<BunInstall>,
  env: Pinned<Loader>,
  diagnostics: NpmrcDiagnostics,
  npmrcPaths: Lasting<Bytes[]>,
): void {
  const log = Log.init();
  const configs = pinned(new Records<ConfigItem>());
  const sources = pinned(new Vec<Pinned<Source>>());
  for (const npmrcPath of npmrcPaths) {
    const source = caught((): Pinned<Source> => sourceFromFile(npmrcPath, true), ThrownSysErrorError);
    if (!(source instanceof ThrownSysErrorError)) {
      const result2 = failureOf(() => source.checkParseableLen(log, "INI document"), ThrownSourceTooLarge);
      if (result2 instanceof ThrownSourceTooLarge) {
        reportLog(log, diagnostics);
        continue;
      }
      sources.push(source);
    } else {
      continue;
    }
    const sourceIdx = sources.length - 1;
    parseNpmrcInto(install, env, log, sources.room[sourceIdx], sourceIdx, configs);
    handleOom2(true);
    reportLog(log, diagnostics);
  }
  resolveUrlAuth(install, bunfig, configs.all(), sources.all(), log);
  reportLog(log, diagnostics);
}

/** Prints and clears `log`, under a header that names the file of its first error. */
function reportLog(log: Log, diagnostics: NpmrcDiagnostics): void {
  if (diagnostics === NpmrcDiagnostics.Discard) {
    log.reset();
    return;
  }
  if (log.hasErrors()) {
    const result = log.msgs.all().find(item => item.kind === Kind0.Err) ?? null;
    const location = result !== null ? result.data.location : null;
    const path = location !== null ? location.file : NOTHING;
    const p = log.errors === 1 ? "an error" : "errors";
    printTintedTo(
      Destination.Stderr,
      c => `${c.yellow}warn${c.r}${c.d}:${c.r} Encountered ${p} while reading ${c.b}${asUtf8(path)}${c.r}:\n\n`,
    );
    flush();
  }
  log.print(errorWriter());
  log.reset();
}

function urlOrDefault(url: Bytes): Bytes {
  "use inline";
  if (url.length === 0) return bytesNear(REGISTRY_DEFAULT_URL);
  return url;
}

/** A URL as npm's key walk sees it: its WHATWG serialization without the scheme and the query. */
export class RegistryKey implements Value {
  constructor(
    /** `<host><path>/`, which is npm's key for the registry itself and where the walk starts. */
    readonly key: Bytes,
    /**
     * `key` with the default port of the URL's scheme written out. Lines like `//host:443/`
     * are matched before the walk.
     */
    readonly withDefaultPort: Bytes | null,
  ) {}

  static fromUrl(urlBytes: Bytes): RegistryKey {
    const fromString = URL.fromString(stringViewBorrowUtf8(urlBytes));
    const owned = fromString instanceof ThrownUrlErrorError ? null : fromString;
    const url: Pinned<URL> = owned !== null ? owned.url() : URL.parse(urlBytes);
    return RegistryKey.fromParsed(url);
  }

  /** The key of a URL that is already a WHATWG serialisation, without parsing it again. */
  static fromParsed(url: Pinned<URL>): RegistryKey {
    // `pathname` includes the query. `path` doesn't, but it collapses a one-byte path such
    // as `/r/` to `/`.
    const pathname = url.pathname;
    const pathEnd = indexOfCharUsize(pathname, ch("?")) ?? pathname.length;
    const path = stripSuffix(cut(pathname, 0, pathEnd), "/") ?? cut(pathname, 0, pathEnd);
    const defaultPort = url.port.length !== 0 ? null : url.isHttps() ? letters(":443") : url.isHttp() ? letters(":80") : null;
    const key = pinned(new Buf(url.host.length + 0 + path.length + 1));
    key.add(url.host);
    makeAsciiLowercase(key.bytes());
    key.addText("");
    key.add(path);
    key.push(ch("/"));
    let withDefaultPort: Bytes | null;
    if (defaultPort !== null) {
      const key = pinned(new Buf(url.host.length + defaultPort.length + path.length + 1));
      key.add(url.host);
      makeAsciiLowercase(key.bytes());
      key.add(defaultPort);
      key.add(path);
      key.push(ch("/"));
      withDefaultPort = key.bytes();
    } else {
      withDefaultPort = null;
    }
    return new RegistryKey(key.bytes(), withDefaultPort);
  }
}

/**
 * npm's config is a flat map, so a key that's repeated across `.npmrc` files collapses to the
 * last one read.
 */
function lookup(configs: Lasting<ConfigItem[]>, key: Bytes, opt: ConfigOpt): Pinned<ConfigItem> | null {
  let found: Pinned<ConfigItem> | null = null;
  for (let i = configs.length - 1; i >= 0; i--) {
    const confItem = configs[i];
    if (confItem.optname === opt && isSame(confItem.registryUrl, key)) {
      found = confItem;
      break;
    }
  }
  return found;
}

/** npm's `Buffer.from(value, "base64")`, which skips invalid bytes and never fails. */
function decodePassword(value: Bytes): Bytes {
  // The bytes it would skip include the CR, LF and NUL that `Scope.fromApi` refuses, so
  // leave them in for that check.
  if (containsAny(value, letters("\r\n\u0000"))) return kept(value);
  const decoded = pinned(Buf.filled(decodeLenientLen(value.length), 0));
  const count = decodeLenient(decoded.bytes(), value, false);
  decoded.truncate(count);
  return decoded.bytes();
}

/**
 * Follows the order of npm's `hasAuth`, without `certfile` and `keyfile` (no mTLS), which
 * would stop the walk.
 */
function credentialsOfKey(configs: Lasting<ConfigItem[]>, key: Bytes): Pinned<NpmRegistry> | null {
  // npm's `opts[k]` truthiness test, applied after the collapse, so a later `username=`
  // clears an earlier one.
  const credentials = NpmRegistry.default();
  const f = (opt: ConfigOpt): Bytes | null => {
    const configItem = lookup(configs, key, opt);
    if (configItem === null) return null;
    return configItem.value.length !== 0 ? configItem.value : null;
  };
  const token = f(ConfigOpt._AuthToken);
  if (token !== null) {
    credentials.token = kept(token);
  } else {
    const f2 = (opt: ConfigOpt): Bytes | null => {
      const configItem = lookup(configs, key, opt);
      if (configItem === null) return null;
      return configItem.value.length !== 0 ? configItem.value : null;
    };
    const auth = f2(ConfigOpt._Auth);
    if (auth !== null) {
      credentials.auth = kept(auth);
    } else {
      const f3 = (opt: ConfigOpt): Bytes | null => {
        const configItem = lookup(configs, key, opt);
        if (configItem === null) return null;
        return configItem.value.length !== 0 ? configItem.value : null;
      };
      const f33 = f3(ConfigOpt.Username);
      if (f33 === null) return null;
      credentials.username = kept(f33);
      const f4 = (opt: ConfigOpt): Bytes | null => {
        const configItem = lookup(configs, key, opt);
        if (configItem === null) return null;
        return configItem.value.length !== 0 ? configItem.value : null;
      };
      const f42 = f4(ConfigOpt._Password);
      if (f42 === null) return null;
      credentials.password = decodePassword(f42);
    }
  }
  return credentials;
}

/**
 * Fills `install.urlAuth`, which mirrors npm's config map: one entry per key that has a
 * complete credential.
 */
function resolveUrlAuth(
  install: Pinned<BunInstall>,
  bunfig: Pinned<BunInstall>,
  configs: Lasting<ConfigItem[]>,
  sources: Lasting<Pinned<Source>[]>,
  log: Log,
): void {
  install.urlAuth.length = 0;
  for (const config of configs) {
    const key = config.registryUrl;
    if (install.urlAuth.all().some(x => isSame(x.key, key))) continue;
    const credentials = credentialsOfKey(configs, key);
    if (credentials !== null) install.urlAuth.push(new NpmUrlAuth(kept(key), credentials));
  }
  const all = pinned(new Vec<Pinned<ConfigItem>>());
  for (const config of configs) {
    if (!(config.optname === ConfigOpt._Auth && config.value.length === 0)) continue;
    const configItem = lookup(configs, config.registryUrl, ConfigOpt._Auth);
    if (!(configItem !== null && configItem === config)) continue;
    all.push(config);
  }
  const empty = all.all();
  if (empty.length === 0) return;
  const registry = install.defaultRegistry;
  const defaultUrl = registry !== null ? registry.url : NOTHING;
  const scoped = install.scoped;
  const npmRegistryMaps: Lasting<Pinned<NpmRegistryMap>[]> = scoped !== null ? [scoped] : [];
  // No `.npmrc` line applies to a registry that `bunfig.toml` gave credentials too.
  const defaultRegistry = bunfig.defaultRegistry;
  const npmRegistrys: Lasting<Pinned<NpmRegistry>[]> = defaultRegistry !== null ? [defaultRegistry] : [];
  const bunfigScoped = bunfig.scoped;
  const npmRegistryMaps2: Lasting<Pinned<NpmRegistryMap>[]> = bunfigScoped !== null ? [bunfigScoped] : [];
  const bytess: Lasting<Bytes[]> = [urlOrDefault(defaultUrl)];
  const registries = pinned(new Vec<RegistryKey>());
  for (const item of bytess) registries.push(RegistryKey.fromUrl(item));
  for (const part of npmRegistryMaps) {
    for (const item of part.scopes.inner.getValues<Pinned<NpmRegistry>, Vec<Pinned<NpmRegistry>>, Pinned<NpmRegistry>>()) {
      registries.push(RegistryKey.fromUrl(item.url));
    }
  }
  for (const npmRegistry of npmRegistrys) {
    if (npmRegistry.hasCredentials()) continue;
    registries.push(RegistryKey.fromUrl(urlOrDefault(npmRegistry.url)));
  }
  for (const part of npmRegistryMaps2) {
    for (const item of part.scopes.inner.getValues<Pinned<NpmRegistry>, Vec<Pinned<NpmRegistry>>, Pinned<NpmRegistry>>()) {
      if (item.hasCredentials()) continue;
      registries.push(RegistryKey.fromUrl(urlOrDefault(item.url)));
    }
  }
  for (const item of empty) {
    // Without its trailing `/` the key is a distinct one, which the walk visits right after the slashed one.
    const registryKeys = registries.all();
    if (registryKeys.some(x => isSame(item.registryUrl, x.key) || isSame(item.registryUrl, cut(x.key, 0, x.key.length - 1))))
      log.addErrorOpts(
        letters("ignoring empty _auth value"),
        new AddErrorOptions(sources[item.sourceIdx], item.loc, /* len */ 0, /* redactSensitiveInformation */ true),
      );
  }
}

/** Single-file entry point (the `bun:internal-for-testing` hook). */
export function loadNpmrc(install: Pinned<BunInstall>, env: Pinned<Loader>, log: Log, source: Pinned<Source>): void {
  const configs = pinned(new Records<ConfigItem>());
  parseNpmrcInto(install, env, log, source, 0, configs);
  const sources: Lasting<Pinned<Source>[]> = [source];
  resolveUrlAuth(install, BunInstall.default(), configs.all(), sources, log);
}

/** One file's options, `registry=` lines and `//host/…:<opt>=` lines (onto `configs`). */
function parseNpmrcInto(
  install: Pinned<BunInstall>,
  env: Pinned<Loader>,
  log: Log,
  source: Pinned<Source>,
  sourceIdx: u32,
  configs: Pinned<Records<ConfigItem>>,
): void {
  const parser = pinned(Parser.init(source, env));
  parser.parse();
  // Need to be very, very careful here with strings.
  // They are allocated in the Parser's arena, which of course gets
  // deinitialized at the end of the scope.
  // We need to dupe all strings
  const out = parser.out;
  // Relative paths in a `.npmrc` are resolved against the directory that contains it.
  const dir = dirnameOrRoot(source.path.text);
  const query = out.asProperty(letters("registry"));
  if (query !== null) {
    const str_ = query.expr.asUtf8StringLiteral();
    if (str_ !== null) {
      const registry = NpmRegistry.fromUrl(str_);
      registry.declaredInNpmrc = true;
      install.defaultRegistry = registry;
    }
  }
  const outQuery = out.asProperty(letters("cache"));
  if (outQuery !== null) {
    const str_ = outQuery.expr.asUtf8StringLiteral();
    if (str_ !== null) {
      install.cacheDirectory = BunInstall.resolvePath(dir, cowDeref_U8s(fromPortable(str_)));
    } else {
      const b = outQuery.expr.asBool();
      if (b !== null) install.disableCache = !b;
    }
  }
  const query2 = out.asProperty(letters("dry-run"));
  if (query2 !== null) {
    const str_ = query2.expr.asUtf8StringLiteral();
    if (str_ !== null) {
      install.dryRun = isText(str_, "true");
    } else {
      const b = query2.expr.asBool();
      if (b !== null) install.dryRun = b as boolean | null;
    }
  }
  const ca = out.asProperty(letters("ca"));
  const cafile = out.asProperty(letters("cafile"));
  // `ca` and `cafile` are one setting, so a file that sets either one replaces both.
  if (ca !== null || cafile !== null) {
    install.ca = null as Ca | null;
    install.cafile = null as Bytes | null;
  }
  if (ca !== null) {
    const str_ = ca.expr.asUtf8StringLiteral();
    if (str_ !== null) {
      install.ca = { kind: CaKind.Str, value: kept(str_) } as Ca | null;
    } else {
      const data = ca.expr.data;
      if (data.kind === DataKind.EArray) {
        const arr = data.value;
        const list = pinned(roomy<Bytes>(vecLenU32(storeRefAsPtr<EArray>(arr)!.items)));
        for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items)) {
          const s = item.asStringCloned();
          if (s !== null) list.push(kept(s));
        }
        install.ca = { kind: CaKind.List, value: list.all() } as Ca | null;
      }
    }
  }
  if (cafile !== null) {
    const cafile2 = cafile.expr.asStringCloned();
    if (cafile2 !== null) install.cafile = BunInstall.resolvePath(dir, cowDeref_U8s(fromPortable(cafile2)));
  }
  const all: Lasting<[Bytes, boolean][]> = [
    [letters("omit"), false],
    [letters("include"), true],
  ];
  for (const [key, save] of all) {
    const query = out.asProperty(key);
    if (query === null) continue;
    const data = query.expr.data;
    const items: Lasting<Expr[]> =
      data.kind === DataKind.EArray ? vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(data.value)!.items) : [query.expr];
    for (const item of items) {
      const data = item.data;
      if (data.kind !== DataKind.EString) continue;
      const str_ = data.value;
      if (storeRefAsPtr<Pinned<EString>>(str_)!.eqlComptime(letters("dev"))) install.saveDev = save;
      else if (storeRefAsPtr<Pinned<EString>>(str_)!.eqlComptime(letters("peer"))) install.savePeer = save;
      else if (storeRefAsPtr<Pinned<EString>>(str_)!.eqlComptime(letters("optional"))) install.saveOptional = save;
    }
  }
  const bytess: Lasting<[Bytes, Aim<boolean | null>][]> = [
    [letters("ignore-scripts"), new ToIgnoreScriptsOfBunInstall(install)],
    [letters("link-workspace-packages"), new ToLinkWorkspacePackagesOfBunInstall(install)],
    [letters("save-exact"), new ToExactOfBunInstall(install)],
    [letters("provenance"), new ToProvenanceOfBunInstall(install)],
    [letters("hoist"), new ToHoistOfBunInstall(install)],
  ];
  for (const [key, option] of bytess) {
    const expr = out.get(key);
    const value = expr !== null ? npmrcBool(expr) : null;
    if (value !== null) aim<boolean | null>(option, value);
  }
  const installStrategyExpr = out.get(letters("install-strategy"));
  if (installStrategyExpr !== null) {
    const installStrategyStr = installStrategyExpr.asString();
    if (installStrategyStr !== null) {
      // TODO
      if (isText(installStrategyStr, "hoisted")) {
        install.nodeLinker = NodeLinker.Hoisted as NodeLinker | null;
      } else if (isText(installStrategyStr, "linked")) {
        install.nodeLinker = NodeLinker.Isolated as NodeLinker | null;
      } else if (isText(installStrategyStr, "nested") || isText(installStrategyStr, "shallow")) {
      }
    }
  }
  // yarn & pnpm option
  const nodeLinkerExpr = out.get(letters("node-linker"));
  if (nodeLinkerExpr !== null) {
    const nodeLinkerStr = nodeLinkerExpr.asString();
    if (nodeLinkerStr !== null) {
      const nodeLinker = nodelinkermapGet(nodeLinkerStr);
      if (nodeLinker !== null) install.nodeLinker = nodeLinker as NodeLinker | null;
    }
  }
  const bytess2: Lasting<[Bytes, Aim<PnpmMatcher | null>][]> = [
    [letters("public-hoist-pattern"), new ToPublicHoistPatternOfBunInstall(install)],
    [letters("hoist-pattern"), new ToHoistPatternOfBunInstall(install)],
  ];
  for (const [key, pattern] of bytess2) {
    const expr = out.get(key);
    if (expr !== null) {
      const result = caught(() => pnpmMatcherFromExpr(expr, log, source), ThrownFromExprError);
      let pnpmMatcher: PnpmMatcher | null;
      if (!(result instanceof ThrownFromExprError)) {
        pnpmMatcher = result;
      } else {
        if (result instanceof ThrownFromExprError && result.error === FromExprError.OutOfMemory) givenUp();
        log.reset();
        pnpmMatcher = null;
      }
      aim<PnpmMatcher | null>(pattern, pnpmMatcher);
    }
  }
  const old = install.scoped;
  install.scoped = null as Pinned<NpmRegistryMap> | null;
  const registryMap = old ?? NpmRegistryMap.default();
  const outObj = dataEObject(parser.out.data)!;
  for (const prop of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(outObj)!.properties)) {
    const { key: keyexpr, value } = prop;
    if (!(keyexpr !== null && value !== null)) continue;
    // A known option without a string value (`=true`, no `=`) is not a typo.
    const key = keyexpr.asUtf8StringLiteral();
    const value2 = value.asUtf8StringLiteral();
    if (!(key !== null && value2 !== null)) continue;
    const rest = stripPrefix(key, "@");
    const scope = rest !== null ? stripSuffix(rest, ":registry") : null;
    if (scope !== null) {
      const registry = NpmRegistry.fromUrl(value2);
      registry.declaredInNpmrc = true;
      registryMap.scopes.put(scope, registry);
      continue;
    }
    // `//<key>:<option>`. No option name holds a colon.
    const colon = immutableLastIndexOfChar(key, ch(":"));
    if (!(colon !== null && startsWithText(key, "//"))) continue;
    const word = cut(key, colon + 1);
    const configOpt: ConfigOpt | null = isUtf8(word) ? orNull(() => configOptFromStr(latin1(word)), ThrownParseError) : null;
    if (configOpt === null) {
      // A `/` right before the colon: in `//host/:_auth:dXNl…`, the word is the
      // credential.
      if (key[colon - 1] === ch("/") && !containsChar(word, ch("/")) && foldsToCredentialOption(word)) {
        // No excerpt, because the redactor doesn't recognize a secret under a
        // misspelled name.
        log.addWarningFmtNoExcerpt(source, keyexpr.loc, `ignoring unknown .npmrc option ${asUtf8(word)}`);
      }
      continue;
    }
    if (configOpt === ConfigOpt.Certfile || configOpt === ConfigOpt.Keyfile) {
      // `put` stamps the key with the value's loc, so walk back over `<key>=` to the option name.
      const loc = locToNullable(keyexpr.loc);
      const optnameLoc = loc !== null ? (loc - (key.length - colon)) | 0 : keyexpr.loc;
      if (ENABLE_ANSI_COLORS_STDERR[0]) {
        log.addWarningFmt(source, optnameLoc, `\u001b[1m${FromFrom(configOpt)}\u001b[0m is not supported; ignoring this .npmrc option`);
      } else {
        log.addWarningFmt(source, optnameLoc, `${FromFrom(configOpt)} is not supported; ignoring this .npmrc option`);
      }
      continue;
    }
    // Credentials are resolved later, once, over the lines of every `.npmrc`.
    configs.push(new ConfigItem(/* registryUrl */ normalizeKey(cut(key, 2, colon)), configOpt, kept(value2), keyexpr.loc, sourceIdx));
  }
  install.scoped = registryMap;
}

/**
 * `PnpmMatcher.fromExpr` operating on `Expr`. The matcher construction is delegated
 * to the shared `createMatcher` helper in `NodeLinker`.
 */
function pnpmMatcherFromExpr(expr: Expr, log: Log, source: Pinned<Source>): PnpmMatcher {
  const matchers = pinned(new Vec<Matcher>());
  let hasInclude: boolean = false;
  let hasExclude: boolean = false;
  const data = expr.data;
  const patterns: Lasting<Expr[]> =
    data.kind === DataKind.EArray ? vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(data.value)!.items) : [expr];
  for (const patternExpr of patterns) {
    const pattern = patternExpr.asStringCloned();
    if (pattern === null) {
      log.addErrorOpts(
        letters("Expected a string or an array of strings"),
        new AddErrorOptions(source, patternExpr.loc, /* len */ 0, /* redactSensitiveInformation */ true),
      );
      throw new ThrownFromExprError(FromExprError.UnexpectedExpr);
    }
    const matcher = createMatcher(pattern);
    hasInclude = hasInclude || !matcher.isExclude;
    hasExclude = hasExclude || matcher.isExclude;
    matchers.push(matcher);
  }
  const behavior = !hasInclude
    ? Behavior.AllMatchersExclude
    : !hasExclude
      ? Behavior.AllMatchersInclude
      : Behavior.HasExcludeAndIncludeMatchers;
  return new PnpmMatcher(matchers.all(), behavior);
}
