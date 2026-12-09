"use on demand";
"use among threads";
import { Buf, concat, listed, trimAscii, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isSame, isText, lower, startsWithText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../rust/formatting.ts";
import { floatIn } from "../../rust/rare.ts";
import { Pulled, Vec, pinned, vecCopied, vecOf } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { bitOf, latin1, letters } from "dough";
import { sortedKeyIndex } from "../bun-core/comptime-string-map.ts";
import { split } from "../bun-core/string/immutable.ts";
import { CHOICES_TABLE } from "../common/tables.ts";
import { normalizeNonListOptionValue, stringsToLower } from "./config.ts";
import { type ExprId, ExprKindTag, IdList, type PropId, PropKind, Span, exprIdFrom, isParenthesized, propIdFrom } from "./hir.ts";
import {
  type Json,
  JsonKind,
  type TsConfigSourceFile,
  jsonAsArray,
  jsonAsBool,
  jsonAsObject,
  jsonAsStr,
  jsonClone,
  jsonEq,
} from "./json.ts";
import { KEY_BLOB_LIBS, KEY_LENS_LIBS, libsContains } from "./resolve.ts";

const ELEMENT_TABLE: Lasting<Bytes[]> = [
  letters("files"),
  letters("include"),
  letters("exclude"),
  letters("references"),
  letters("extends"),
  letters("compileOnSave"),
  letters("compilerOptions"),
  letters("typeAcquisition"),
];

const VALUES_OPTIONS_TABLE: Lasting<Bytes[]> = [
  letters("preserve"),
  letters("react-native"),
  letters("react-jsx"),
  letters("react-jsxdev"),
  letters("react"),
];

const VALUES_OPTIONS_COMMONJS_ETC: Lasting<Bytes[]> = [
  letters("commonjs"),
  letters("es6"),
  letters("es2015"),
  letters("es2020"),
  letters("es2022"),
  letters("esnext"),
  letters("node16"),
  letters("node18"),
  letters("node20"),
  letters("nodenext"),
  letters("preserve"),
];

const VALUES_OPTIONS_AMD_ETC: Lasting<Bytes[]> = [letters("amd"), letters("system"), letters("umd")];
const VALUES_OPTIONS_AUTO_ETC: Lasting<Bytes[]> = [letters("auto"), letters("legacy"), letters("force")];
const VALUES_OPTIONS_NODE16_ETC: Lasting<Bytes[]> = [letters("node16"), letters("nodenext"), letters("bundler")];
const VALUES_OPTIONS_CLASSIC_ETC: Lasting<Bytes[]> = [letters("classic"), letters("node"), letters("node10")];
const VALUES_OPTIONS_CRLF_ETC: Lasting<Bytes[]> = [letters("crlf"), letters("lf")];

const VALUES_OPTIONS_ES6_ETC: Lasting<Bytes[]> = [
  letters("es6"),
  letters("es2015"),
  letters("es2016"),
  letters("es2017"),
  letters("es2018"),
  letters("es2019"),
  letters("es2020"),
  letters("es2021"),
  letters("es2022"),
  letters("es2023"),
  letters("es2024"),
  letters("es2025"),
  letters("esnext"),
];

const KEY_LENS_COMMAND_LINE_ONLY_OPTIONS_TABLE: Bytes = listed([4, 12, 13, 6, 10, 5]);

const enum Element {
  String,
  /** `IsFilePath` */
  FilePath,
  Object,
  /** A key of `LibMap` */
  Lib,
}

const enum ConfigOptionsKindKind {
  Boolean,
  String,
  /** `IsFilePath` */
  FilePath,
  Number,
  Object,
  List,
  /** A string or a list of strings. Not `null` (`DisallowNullOrUndefined`). */
  ListOrElement,
  /** The allowed values, and the formerly allowed values. Case-insensitive. */
  OneOf,
}
type ConfigOptionsKind =
  | { readonly kind: ConfigOptionsKindKind.Boolean }
  | { readonly kind: ConfigOptionsKindKind.String }
  | { readonly kind: ConfigOptionsKindKind.FilePath }
  | { readonly kind: ConfigOptionsKindKind.Number }
  | { readonly kind: ConfigOptionsKindKind.Object }
  | { readonly kind: ConfigOptionsKindKind.List; readonly value: Element }
  | { readonly kind: ConfigOptionsKindKind.ListOrElement }
  | { readonly kind: ConfigOptionsKindKind.OneOf; readonly first: Lasting<Bytes[]>; readonly second: Lasting<Bytes[]> };

const OPTIONS_MAX_LEN: usize = 41;
const OPTIONS_MIN_LEN: usize = 3;

const SORTED_BUCKETS_OPTIONS: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
  [9, 3],
  [13, 4],
  [33, 8],
  [69, 14],
  [153, 26],
  [177, 29],
  [222, 34],
  [242, 36],
  [275, 39],
  [311, 42],
  [415, 50],
  [541, 59],
  [646, 66],
  [742, 72],
  [810, 76],
  [972, 85],
  [1105, 92],
  [1205, 97],
  [1226, 98],
  [1248, 99],
  [1271, 100],
  [1343, 103],
  [1393, 105],
  [1497, 109],
  [1524, 110],
  [1636, 114],
  [1636, 114],
  [1636, 114],
  [1667, 115],
  [1699, 116],
  [1699, 116],
  [1733, 117],
  [1733, 117],
  [1733, 117],
  [1733, 117],
  [1733, 117],
  [1772, 118],
  [1772, 118],
  [1813, 119],
];

const SORTED_KEYS_OPTIONS: Bytes = bytesOf(
  "alljsxlibinitnolibpathsquiettypesmodulenoemitoutdirprettystricttargetallowjsbaseurlcheckjsemitbommaprootnewlinenocheckoutfilepluginsprojectrootdirversioncheckerspprofdirrootdirscompositelistfilesnoresolvesourcemaptyperootsjsxfactorysourcerootdeclarationdiagnosticsincrementalalwaysstrictexplainfilesskiplibcheckgeneratetraceimporthelpersinlinesourceslistfilesonlynoemithelpersnoemitonerrornoimplicitanystripinternaldeclarationdirdeclarationmaplibreplacementmodulesuffixesnoimplicitthisnounusedlocalsreactnamespaceremovecommentssinglethreadedesmoduleinteropinlinesourcemapisolatedmodulesjsximportsourcemoduledetectiontraceresolutiontsbuildinfofilecustomconditionsdisablesizelimitlistemittedfilesmoduleresolutionpreservesymlinksstrictnullchecksallowunusedlabelsnoerrortruncationnoimplicitreturnsresolvejsonmoduledownleveliterationerasablesyntaxonlygeneratecpuprofileignoredeprecationsjsxfragmentfactorynoimplicitoverridenounusedparameterspreserveconstenumsstabletypeorderingdeduplicatepackagesemitdeclarationonlyextendeddiagnosticspreservewatchoutputskipdefaultlibcheckstrictbindcallapplystrictfunctiontypesallowumdglobalaccessallowunreachablecodeisolateddeclarationsmaxnodemodulejsdepthverbatimmodulesyntaxemitdecoratormetadataexperimentaldecoratorsusedefineforclassfieldsallowarbitraryextensionsdisablesolutionsearchingnouncheckedindexedaccessresolvepackagejsonexportsresolvepackagejsonimportsallowimportingtsextensionsexactoptionalpropertytypesnofallthroughcasesinswitchuseunknownincatchvariablesstrictbuiltiniteratorreturnallowsyntheticdefaultimportsdisablereferencedprojectloadnouncheckedsideeffectimportsstrictpropertyinitializationrewriterelativeimportextensionsforceconsistentcasinginfilenamesnopropertyaccessfromindexsignaturedisablesourceofprojectreferenceredirectassumechangesonlyaffectdirectdependencies",
);

const SORTED_ORDER_OPTIONS: Lasting<u16[]> = [
  0, 45, 49, 40, 71, 80, 88, 114, 56, 62, 78, 86, 103, 110, 3, 10, 11, 25, 54, 60, 61, 79, 81, 87, 95, 118, 12, 82, 96, 13, 52, 73, 100,
  113, 46, 101, 15, 19, 39, 8, 32, 99, 36, 38, 42, 53, 63, 64, 67, 109, 16, 17, 50, 59, 70, 76, 89, 90, 97, 29, 41, 44, 48, 57, 111, 112,
  14, 21, 51, 58, 84, 107, 7, 65, 69, 91, 24, 28, 35, 37, 47, 68, 77, 83, 102, 18, 26, 33, 85, 98, 104, 106, 5, 6, 43, 55, 117, 27, 31, 115,
  1, 22, 74, 92, 93, 2, 30, 66, 116, 105, 4, 20, 75, 108, 94, 34, 72, 23, 9,
];

const VALUES_OPTIONS: Lasting<[Bytes, ConfigOptionsKind][]> = [
  [letters("all"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("allowArbitraryExtensions"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("allowImportingTsExtensions"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("allowJs"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("allowSyntheticDefaultImports"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("allowUmdGlobalAccess"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("allowUnreachableCode"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("allowUnusedLabels"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("alwaysStrict"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("assumeChangesOnlyAffectDirectDependencies"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("baseUrl"), { kind: ConfigOptionsKindKind.FilePath }],
  [letters("checkJs"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("checkers"), { kind: ConfigOptionsKindKind.Number }],
  [letters("composite"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("customConditions"), { kind: ConfigOptionsKindKind.List, value: Element.String }],
  [letters("declaration"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("declarationDir"), { kind: ConfigOptionsKindKind.FilePath }],
  [letters("declarationMap"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("deduplicatePackages"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("diagnostics"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("disableReferencedProjectLoad"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("disableSizeLimit"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("disableSolutionSearching"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("disableSourceOfProjectReferenceRedirect"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("downlevelIteration"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("emitBOM"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("emitDeclarationOnly"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("emitDecoratorMetadata"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("erasableSyntaxOnly"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("esModuleInterop"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("exactOptionalPropertyTypes"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("experimentalDecorators"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("explainFiles"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("extendedDiagnostics"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("forceConsistentCasingInFileNames"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("generateCpuProfile"), { kind: ConfigOptionsKindKind.String }],
  [letters("generateTrace"), { kind: ConfigOptionsKindKind.String }],
  [letters("ignoreDeprecations"), { kind: ConfigOptionsKindKind.String }],
  [letters("importHelpers"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("incremental"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("init"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("inlineSourceMap"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("inlineSources"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("isolatedDeclarations"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("isolatedModules"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("jsx"), { kind: ConfigOptionsKindKind.OneOf, first: VALUES_OPTIONS_TABLE, second: [] }],
  [letters("jsxFactory"), { kind: ConfigOptionsKindKind.String }],
  [letters("jsxFragmentFactory"), { kind: ConfigOptionsKindKind.String }],
  [letters("jsxImportSource"), { kind: ConfigOptionsKindKind.String }],
  [letters("lib"), { kind: ConfigOptionsKindKind.List, value: Element.Lib }],
  [letters("libReplacement"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("listEmittedFiles"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("listFiles"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("listFilesOnly"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("mapRoot"), { kind: ConfigOptionsKindKind.String }],
  [letters("maxNodeModuleJsDepth"), { kind: ConfigOptionsKindKind.Number }],
  [letters("module"), { kind: ConfigOptionsKindKind.OneOf, first: VALUES_OPTIONS_COMMONJS_ETC, second: VALUES_OPTIONS_AMD_ETC }],
  [letters("moduleDetection"), { kind: ConfigOptionsKindKind.OneOf, first: VALUES_OPTIONS_AUTO_ETC, second: [] }],
  [
    letters("moduleResolution"),
    { kind: ConfigOptionsKindKind.OneOf, first: VALUES_OPTIONS_NODE16_ETC, second: VALUES_OPTIONS_CLASSIC_ETC },
  ],
  [letters("moduleSuffixes"), { kind: ConfigOptionsKindKind.List, value: Element.String }],
  [letters("newLine"), { kind: ConfigOptionsKindKind.OneOf, first: VALUES_OPTIONS_CRLF_ETC, second: [] }],
  [letters("noCheck"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noEmit"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noEmitHelpers"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noEmitOnError"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noErrorTruncation"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noFallthroughCasesInSwitch"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noImplicitAny"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noImplicitOverride"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noImplicitReturns"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noImplicitThis"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noLib"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noPropertyAccessFromIndexSignature"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noResolve"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noUncheckedIndexedAccess"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noUncheckedSideEffectImports"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noUnusedLocals"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("noUnusedParameters"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("outDir"), { kind: ConfigOptionsKindKind.FilePath }],
  [letters("outFile"), { kind: ConfigOptionsKindKind.FilePath }],
  [letters("paths"), { kind: ConfigOptionsKindKind.Object }],
  [letters("plugins"), { kind: ConfigOptionsKindKind.List, value: Element.Object }],
  [letters("pprofDir"), { kind: ConfigOptionsKindKind.String }],
  [letters("preserveConstEnums"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("preserveSymlinks"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("preserveWatchOutput"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("pretty"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("project"), { kind: ConfigOptionsKindKind.String }],
  [letters("quiet"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("reactNamespace"), { kind: ConfigOptionsKindKind.String }],
  [letters("removeComments"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("resolveJsonModule"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("resolvePackageJsonExports"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("resolvePackageJsonImports"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("rewriteRelativeImportExtensions"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("rootDir"), { kind: ConfigOptionsKindKind.FilePath }],
  [letters("rootDirs"), { kind: ConfigOptionsKindKind.List, value: Element.FilePath }],
  [letters("singleThreaded"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("skipDefaultLibCheck"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("skipLibCheck"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("sourceMap"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("sourceRoot"), { kind: ConfigOptionsKindKind.String }],
  [letters("stableTypeOrdering"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("strict"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("strictBindCallApply"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("strictBuiltinIteratorReturn"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("strictFunctionTypes"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("strictNullChecks"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("strictPropertyInitialization"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("stripInternal"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("target"), { kind: ConfigOptionsKindKind.OneOf, first: VALUES_OPTIONS_ES6_ETC, second: [letters("es5")] }],
  [letters("traceResolution"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("tsBuildInfoFile"), { kind: ConfigOptionsKindKind.FilePath }],
  [letters("typeRoots"), { kind: ConfigOptionsKindKind.List, value: Element.FilePath }],
  [letters("types"), { kind: ConfigOptionsKindKind.List, value: Element.String }],
  [letters("useDefineForClassFields"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("useUnknownInCatchVariables"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("verbatimModuleSyntax"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("version"), { kind: ConfigOptionsKindKind.Boolean }],
];

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function optionsGetAsciiCaseInsensitive(key: Bytes): [Bytes, ConfigOptionsKind] | null {
  if (key.length < OPTIONS_MIN_LEN || key.length > OPTIONS_MAX_LEN) return null;
  const buf = zeros(41);
  const buf2 = cut(buf, 0, key.length);
  const count = Math.min(buf2.length, key.length);
  for (let i = 0; i < count; i++) {
    const src = key[i];
    buf2[i] = lower(src);
  }
  const at = optionsKeyIndex(buf2);
  return at < 119 ? VALUES_OPTIONS[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function optionsKeyIndex(key: Bytes): u32 {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_OPTIONS, SORTED_BUCKETS_OPTIONS, SORTED_ORDER_OPTIONS);
}

const KEY_BLOB_COMMAND_LINE_ONLY_OPTIONS: Bytes = bytesOf("helpignoreConfiglistFilesOnlylocaleshowConfigwatch");
const KEY_LENS_COMMAND_LINE_ONLY_OPTIONS: Bytes = KEY_LENS_COMMAND_LINE_ONLY_OPTIONS_TABLE;

function commandlineonlyoptionsContains(key: Bytes): boolean {
  switch (key.length) {
    case 4:
      if (isText(key, "help")) return true;
      return false;
    case 5:
      if (isText(key, "watch")) return true;
      return false;
    case 6:
      if (isText(key, "locale")) return true;
      return false;
    case 10:
      if (isText(key, "showConfig")) return true;
      return false;
    case 12:
      if (isText(key, "ignoreConfig")) return true;
      return false;
    case 13:
      if (isText(key, "listFilesOnly")) return true;
      return false;
    default:
      return false;
  }
}

/** An error in an option. */
export class Problem implements Value {
  constructor(
    /** `propertyAssignment` */
    readonly property: PropId,
    /** The list element the error is about. `null`: the whole value. */
    readonly index: usize | null,
    /** TypeScript's message code, and the message arguments. */
    readonly code: u32,
    readonly args: Pinned<Vec<Pinned<Buf>>>,
    /** Its span in the file: start, end. */
    readonly span: [u32, u32] | null,
  ) {}
}

/**
 * Parses `--name text` from a command line. Returns the canonical spelling of the option, which `name` matches
 * case-insensitively, and its value. Returns `null` if there's no such option, its value can't be expressed as a
 * single word, or `text` isn't a valid value for it. Text that isn't a key of the option's `EnumMap` is kept as
 * written, for `invalidEnumType`.
 */
export function fromText(name: Bytes, text: Bytes): [Bytes, Json] | null {
  const asciiCaseInsensitive = optionsGetAsciiCaseInsensitive(name);
  if (asciiCaseInsensitive === null) return null;
  const [asciiCaseInsensitiveName, kind] = asciiCaseInsensitive;
  let value: Json;
  matched: {
    switch (kind.kind) {
      case ConfigOptionsKindKind.Boolean:
        if (eqIgnoreAsciiCase(text, letters("true"))) {
          value = { kind: JsonKind.Bool, value: true };
          break;
        }
        if (eqIgnoreAsciiCase(text, letters("false"))) {
          value = { kind: JsonKind.Bool, value: false };
          break;
        }
        return null;
      case ConfigOptionsKindKind.Object:
        return null;
      case ConfigOptionsKindKind.List: {
        const element = kind.value;
        switch (element) {
          case Element.Object:
            return null;
          default: {
            if (startsWithText(trimAscii(text), "-")) {
              // `ParseListTypeOption`: a flag isn't a list. Only the items of an enum-valued list are trimmed.
              value = { kind: JsonKind.Array, value: new Vec<Json>() };
              break matched;
            }
            const iterator = split(trimAscii(text), letters(","));
            const all = pinned(new Vec<Json>());
            for (let item = iterator.iteratorNext(); item !== null; item = iterator.iteratorNext()) {
              const item2 = (element as Element) === Element.Lib ? trimAscii(item) : item;
              if (item2.length === 0) continue;
              all.push({ kind: JsonKind.String, value: convertJsonOptionOfEnumType(kind, item2) ?? pinned(Buf.of(item2)) });
            }
            value = { kind: JsonKind.Array, value: all };
            break matched;
          }
        }
        unreachable();
      }
      case ConfigOptionsKindKind.ListOrElement:
        return null;
      case ConfigOptionsKindKind.String:
      case ConfigOptionsKindKind.FilePath:
        value = { kind: JsonKind.String, value: pinned(Buf.of(text)) };
        break;
      case ConfigOptionsKindKind.OneOf:
        value = { kind: JsonKind.String, value: convertJsonOptionOfEnumType(kind, trimAscii(text)) ?? pinned(Buf.of(text)) };
        break;
      case ConfigOptionsKindKind.Number: {
        const bytes = trimAscii(text);
        if (!isUtf8(bytes)) return null;
        const float = floatIn(latin1(bytes));
        if (float === null) return null;
        value = { kind: JsonKind.Number, value: float };
        break;
      }
    }
  }
  return [asciiCaseInsensitiveName, value];
}

/** Returns the allowed values of the option `name`, matched case-insensitively, if it's enum-valued or boolean. */
export function choices(name: Bytes): Lasting<Bytes[]> | null {
  const asciiCaseInsensitive = optionsGetAsciiCaseInsensitive(name);
  if (asciiCaseInsensitive === null) return null;
  const x = asciiCaseInsensitive[1];
  if (x.kind === ConfigOptionsKindKind.Boolean) return CHOICES_TABLE;
  if (x.kind === ConfigOptionsKindKind.OneOf) {
    const now = x.first;
    return now;
  }
  return null;
}

/**
 * `createDiagnosticForInvalidEnumType` for `value`, which `fromText` produced for the option `name`. Returns the
 * allowed values if `value`, or one of its items, isn't a key of `EnumMap`.
 */
export function invalidEnumType(name: Bytes, value: Json): Pinned<Vec<Bytes>> | null {
  const asciiCaseInsensitive = optionsGetAsciiCaseInsensitive(name);
  if (asciiCaseInsensitive === null) return null;
  const kind = asciiCaseInsensitive[1];
  if (kind.kind === ConfigOptionsKindKind.OneOf) {
    const now = kind.first;
    const str = jsonAsStr(value);
    return !(str !== null && convertJsonOptionOfEnumType(kind, str) !== null) ? vecCopied(now) : null;
  }
  if (kind.kind === ConfigOptionsKindKind.List && kind.value === Element.Lib) {
    const array = jsonAsArray(value);
    if (array === null) return null;
    const hasOnlyKeys = array.every(x => {
      const str = jsonAsStr(x);
      return str !== null && convertJsonOptionOfEnumType(kind, str) !== null;
    });
    if (!hasOnlyKeys) {
      let off: usize = 0;
      const all = pinned(new Vec<Bytes>());
      all.reserve(107);
      for (const item of KEY_LENS_LIBS) {
        const key = cut(KEY_BLOB_LIBS, off, off + item);
        off += item;
        all.push(key);
      }
      return all;
    }
    return null;
  }
  return null;
}

/**
 * `convertJsonOptionOfEnumType`: returns the key of `EnumMap` that `value` matches case-insensitively. `kind` is the
 * option's kind, or the kind of the list whose `Elements` the option is.
 */
function convertJsonOptionOfEnumType(kind: ConfigOptionsKind, value: Bytes): Pinned<Buf> | null {
  const key = pinned(stringsToLower(value));
  let isKey: boolean;
  if (kind.kind === ConfigOptionsKindKind.OneOf) {
    const now = kind.first;
    const once = kind.second;
    let found: boolean = false;
    outer: {
      for (const item of now) {
        if (isSame(item, key.bytes())) {
          found = true;
          break outer;
        }
      }
      for (const item of once) {
        if (isSame(item, key.bytes())) {
          found = true;
          break outer;
        }
      }
    }
    isKey = found;
  } else if (kind.kind === ConfigOptionsKindKind.List && kind.value === Element.Lib) {
    isKey = libsContains(key.bytes());
  } else {
    isKey = false;
  }
  return isKey ? key : null;
}

/**
 * The rest of `convertJsonOption`, for a value of the right type. `convertJsonOptionOfListType` converts the elements
 * first, and turns those for which `isInvalid` returns true into nil. It then drops falsy elements unless
 * `listPreserveFalsyValues` is set. A `""` path is no longer falsy at that point, because it was resolved against
 * `basePath`.
 */
export function converted(name: Bytes, value: Json, basePath: Bytes, isInvalid: (a: usize) => boolean): Json {
  const kind = kindOf(name);
  if (kind !== null && kind.kind === ConfigOptionsKindKind.List && value.kind === JsonKind.Array) {
    const all = value.value.all();
    const vec = pinned(new Vec<Json>());
    for (let item = 0; item < all.length; item++) {
      const allItem = all[item];
      if (isInvalid(item)) continue;
      const item2 = convertedNonList(kind, allItem, basePath);
      switch (item2.kind) {
        case JsonKind.Null:
          continue;
        case JsonKind.Bool:
          if (!item2.value) continue;
          break;
        case JsonKind.Number: {
          const number = item2.value;
          if (number === 0) continue;
          break;
        }
        case JsonKind.String: {
          const text = item2.value;
          if (text.length === 0 && !isText(name, "moduleSuffixes")) continue;
          break;
        }
      }
      vec.push(item2);
    }
    return { kind: JsonKind.Array, value: vec };
  }
  return convertedNonList(kind, value, basePath);
}

/**
 * `converted` for a value that isn't a list. `kind` is the option's kind, or the kind of the list whose `Elements` the
 * option is.
 */
function convertedNonList(kind: ConfigOptionsKind | null, value: Json, basePath: Bytes): Json {
  if (
    kind !== null &&
    (kind.kind === ConfigOptionsKindKind.FilePath || (kind.kind === ConfigOptionsKindKind.List && kind.value === Element.FilePath)) &&
    value.kind === JsonKind.String
  ) {
    const path = value.value;
    return { kind: JsonKind.String, value: normalizeNonListOptionValue(path.bytes(), basePath) };
  }
  if (
    kind !== null &&
    (kind.kind === ConfigOptionsKindKind.OneOf || (kind.kind === ConfigOptionsKindKind.List && kind.value === Element.Lib)) &&
    value.kind === JsonKind.String
  ) {
    const text = value.value;
    const convertJsonOption = convertJsonOptionOfEnumType(kind, text.bytes());
    return convertJsonOption !== null ? { kind: JsonKind.String, value: convertJsonOption } : jsonClone(value);
  }
  return jsonClone(value);
}

function kindOf(name: Bytes): ConfigOptionsKind | null {
  "use inline";
  const asciiCaseInsensitive = optionsGetAsciiCaseInsensitive(name);
  if (asciiCaseInsensitive === null) return null;
  return isSame(asciiCaseInsensitive[0], name) ? asciiCaseInsensitive[1] : null;
}

/** `IsFilePath` for the option `name` or for the elements of its list value. */
export function isFilePath(name: Bytes): boolean {
  const kind = kindOf(name);
  if (
    kind !== null &&
    (kind.kind === ConfigOptionsKindKind.FilePath || (kind.kind === ConfigOptionsKindKind.List && kind.value === Element.FilePath))
  )
    return true;
  return false;
}

/** True if the option `name` has the kind `CommandLineOptionTypeList`. */
export function isList(name: Bytes): boolean {
  const kind = kindOf(name);
  if (kind !== null && kind.kind === ConfigOptionsKindKind.List) return true;
  return false;
}

/** True if the option `name` has the kind `CommandLineOptionTypeEnum`. */
export function isEnum(name: Bytes): boolean {
  const kind = kindOf(name);
  if (kind !== null && kind.kind === ConfigOptionsKindKind.OneOf) return true;
  return false;
}

/**
 * The name of `CommandLineCompilerOptionsMap.Get(name)`, which matches `name` case-insensitively. The map has the
 * command-line-only options too.
 */
export function possibleOption(name: Bytes): Bytes | null {
  const option = optionsGetAsciiCaseInsensitive(name);
  if (option !== null) return option[0];
  let off: usize = 0;
  let found: Bytes | null = null;
  for (const item of KEY_LENS_COMMAND_LINE_ONLY_OPTIONS) {
    const key = cut(KEY_BLOB_COMMAND_LINE_ONLY_OPTIONS, off, off + item);
    off += item;
    if (eqIgnoreAsciiCase(key, name)) {
      found = key;
      break;
    }
  }
  return found;
}

/** The object of a configuration file that the options are in. */
export const enum In {
  CompilerOptions,
  /** `tsconfigRootOptionsMap`. A property that isn't in it isn't an error, except for `excludes`. */
  Root,
  TypeAcquisition,
}

/** `typeAcquisitionDecls` */
const TYPE_ACQUISITION_OPTIONS: [
  [Bytes, ConfigOptionsKind],
  [Bytes, ConfigOptionsKind],
  [Bytes, ConfigOptionsKind],
  [Bytes, ConfigOptionsKind],
] = [
  [letters("enable"), { kind: ConfigOptionsKindKind.Boolean }],
  [letters("include"), { kind: ConfigOptionsKindKind.List, value: Element.String }],
  [letters("exclude"), { kind: ConfigOptionsKindKind.List, value: Element.String }],
  [letters("disableFilenameBasedTypeAcquisition"), { kind: ConfigOptionsKindKind.Boolean }],
];

/** `*CommandLineOption`, as far as `convertToJson` reads it. */
export const enum DeclarationKind {
  /** `tsconfigRootOptionsMap` */
  Root,
  Of,
}
export type Declaration =
  | { readonly kind: DeclarationKind.Root }
  | { readonly kind: DeclarationKind.Of; readonly first: Bytes; readonly second: ConfigOptionsKind };

/** `ElementOptions.Get(key)`, if `key` is spelled exactly like its name. */
export function declarationElement(self: Declaration, key: Bytes): Declaration | null {
  switch (self.kind) {
    case DeclarationKind.Root: {
      const names = ELEMENT_TABLE;
      const name = names.find(item => isSame(item, key)) ?? null;
      if (name === null) return null;
      const kind = kindOfRoot(name);
      if (kind === null) return null;
      return { kind: DeclarationKind.Of, first: name, second: kind };
    }
    case DeclarationKind.Of:
      if (isText(self.first, "compilerOptions") && self.second.kind === ConfigOptionsKindKind.Object) {
        const asciiCaseInsensitive = optionsGetAsciiCaseInsensitive(key);
        if (asciiCaseInsensitive === null) return null;
        return isSame(asciiCaseInsensitive[0], key)
          ? { kind: DeclarationKind.Of, first: asciiCaseInsensitive[0], second: asciiCaseInsensitive[1] }
          : null;
      }
      if (isText(self.first, "typeAcquisition") && self.second.kind === ConfigOptionsKindKind.Object) {
        let found: [Bytes, ConfigOptionsKind] | null = null;
        for (const item of [
          TYPE_ACQUISITION_OPTIONS[0],
          TYPE_ACQUISITION_OPTIONS[1],
          TYPE_ACQUISITION_OPTIONS[2],
          TYPE_ACQUISITION_OPTIONS[3],
        ] as const) {
          if (isSame(item[0], key)) {
            found = item;
            break;
          }
        }
        if (found === null) return null;
        return { kind: DeclarationKind.Of, first: found[0], second: found[1] };
      }
      return null;
  }
  unreachable();
}

/** `Name` */
export function declarationName(self: Declaration): Bytes {
  "use inline";
  if (self.kind === DeclarationKind.Root) return letters("undefined");
  return self.first;
}

/** `getCompilerOptionValueTypeString` */
export function declarationValueTypeName(self: Declaration): Bytes {
  switch (self.kind) {
    case DeclarationKind.Root:
      return letters("object");
    case DeclarationKind.Of:
      switch (self.second.kind) {
        case ConfigOptionsKindKind.Object:
          return letters("object");
        case ConfigOptionsKindKind.Boolean:
          return letters("boolean");
        case ConfigOptionsKindKind.String:
        case ConfigOptionsKindKind.FilePath:
          return letters("string");
        case ConfigOptionsKindKind.Number:
          return letters("number");
        case ConfigOptionsKindKind.OneOf:
          return letters("enum");
        case ConfigOptionsKindKind.List:
          return letters("Array");
        case ConfigOptionsKindKind.ListOrElement:
          return letters("string or Array");
      }
      unreachable();
  }
}

/** `tsconfigRootOptionsMap` */
function kindOfRoot(name: Bytes): ConfigOptionsKind | null {
  if (isText(name, "files") || isText(name, "include") || isText(name, "exclude")) {
    return { kind: ConfigOptionsKindKind.List, value: Element.String };
  }
  if (isText(name, "references")) return { kind: ConfigOptionsKindKind.List, value: Element.Object };
  if (isText(name, "extends")) return { kind: ConfigOptionsKindKind.ListOrElement };
  if (isText(name, "compileOnSave")) return { kind: ConfigOptionsKindKind.Boolean };
  if (isText(name, "compilerOptions") || isText(name, "typeAcquisition")) return { kind: ConfigOptionsKindKind.Object };
  return null;
}

/**
 * Returns the errors of `onPropertySet`, which runs `convertJsonOption`, for each property of the object `object` in
 * `file`.
 */
export function problems(file: Pinned<TsConfigSourceFile>, object: ExprId, within: In): Vec<Problem> {
  const out = pinned(new Vec<Problem>());
  const kind = file.hir.exprs[object].kind;
  const props = kind.kind === ExprKindTag.Object && !isParenthesized(file.hir, object) ? kind.value : Span.defaultPropId();
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const item = propIdFrom(i);
    if (file.hir.props[item].kind !== PropKind.Init) continue;
    const f = (p: PropId): [PropId, Bytes] | null => {
      const getTextOfPropertyName = file.tryGetTextOfPropertyName(p);
      if (getTextOfPropertyName === null) return null;
      return [p, getTextOfPropertyName];
    };
    const propId = f(item);
    if (propId === null) continue;
    if (propId[1].length === 0) continue;
    const [property, name] = propId;
    const name2 = pinned(Buf.of(name));
    const json: Json = file.convertPropertyValueToJson(file.initializer(property));
    const nameSpan: [u32, u32] | null = file.nameSpan(property);
    const valueSpan: [u32, u32] | null = file.span(file.initializer(property));
    if (within === In.CompilerOptions && commandlineonlyoptionsContains(name2.bytes())) {
      out.push(new Problem(property, /* index */ null, /* code */ 6266, /* args */ vecOf<Pinned<Buf>>([name2.clone()]), nameSpan));
      continue;
    }
    if ((within as In) === In.Root && isText(name2.bytes(), "excludes")) {
      out.push(new Problem(property, /* index */ null, /* code */ 6114, /* args */ new Vec<Pinned<Buf>>(), nameSpan));
      continue;
    }
    // `null` unsets the value from a configuration that this one extends. `onPropertySet` stops there, so an
    // unknown option that is `null` isn't reported.
    if (json.kind === JsonKind.Null && !((within as In) === In.Root && isText(name2.bytes(), "extends"))) continue;
    let kind: ConfigOptionsKind | null;
    switch (within) {
      case In.Root:
        kind = kindOfRoot(name2.bytes());
        break;
      case In.CompilerOptions:
        kind = kindOf(name2.bytes());
        break;
      default: {
        let otherCase: [Bytes, ConfigOptionsKind] | null = null;
        for (const item of [
          TYPE_ACQUISITION_OPTIONS[0],
          TYPE_ACQUISITION_OPTIONS[1],
          TYPE_ACQUISITION_OPTIONS[2],
          TYPE_ACQUISITION_OPTIONS[3],
        ] as const) {
          if (isSame(item[0], name2.bytes())) {
            otherCase = item;
            break;
          }
        }
        kind = otherCase !== null ? otherCase[1] : null;
        break;
      }
    }
    if (kind === null) {
      let suggestion: Bytes | null;
      let with_: u32;
      let without: u32;
      switch (within) {
        case In.Root:
          continue;
        case In.TypeAcquisition: {
          let otherCase: [Bytes, ConfigOptionsKind] | null = null;
          for (const item of [
            TYPE_ACQUISITION_OPTIONS[0],
            TYPE_ACQUISITION_OPTIONS[1],
            TYPE_ACQUISITION_OPTIONS[2],
            TYPE_ACQUISITION_OPTIONS[3],
          ] as const) {
            if (eqIgnoreAsciiCase(item[0], name2.bytes())) {
              otherCase = item;
              break;
            }
          }
          suggestion = otherCase !== null ? otherCase[0] : null;
          with_ = 17018;
          without = 17010;
          break;
        }
        default:
          suggestion = possibleOption(name2.bytes());
          with_ = 5025;
          without = 5023;
          break;
      }
      let code: u32;
      let args: Pinned<Vec<Pinned<Buf>>>;
      if (suggestion !== null) {
        code = with_;
        args = vecOf([name2.clone(), Buf.of(suggestion)]);
      } else {
        code = without;
        args = vecOf([name2.clone()]);
      }
      out.push(new Problem(property, /* index */ null, code, args, nameSpan));
      continue;
    }
    const kind2 = kind;
    const kind3: ConfigOptionsKind =
      kind2.kind === ConfigOptionsKindKind.ListOrElement && json.kind === JsonKind.Array
        ? { kind: ConfigOptionsKindKind.List, value: Element.String }
        : kind2;
    switch (kind3.kind) {
      case ConfigOptionsKindKind.ListOrElement:
        if (jsonAsStr(json) === null) {
          out.push(
            new Problem(
              property,
              /* index */ null,
              /* code */ 5024,
              /* args */ vecOf<Pinned<Buf>>([name2.clone(), Buf.ofText("string or Array")]),
              valueSpan,
            ),
          );
          break;
        }
        break;
      case ConfigOptionsKindKind.Boolean:
        if (jsonAsBool(json) === null) {
          out.push(
            new Problem(
              property,
              /* index */ null,
              /* code */ 5024,
              /* args */ vecOf<Pinned<Buf>>([name2.clone(), Buf.ofText("boolean")]),
              valueSpan,
            ),
          );
          break;
        }
        break;
      case ConfigOptionsKindKind.String:
      case ConfigOptionsKindKind.FilePath:
        if (jsonAsStr(json) === null) {
          out.push(
            new Problem(
              property,
              /* index */ null,
              /* code */ 5024,
              /* args */ vecOf<Pinned<Buf>>([name2.clone(), Buf.ofText("string")]),
              valueSpan,
            ),
          );
          break;
        }
        break;
      case ConfigOptionsKindKind.Number:
        if (json.kind !== JsonKind.Number) {
          out.push(
            new Problem(
              property,
              /* index */ null,
              /* code */ 5024,
              /* args */ vecOf<Pinned<Buf>>([name2.clone(), Buf.ofText("number")]),
              valueSpan,
            ),
          );
          break;
        }
        break;
      case ConfigOptionsKindKind.Object:
        if (jsonAsObject(json) === null) {
          out.push(
            new Problem(
              property,
              /* index */ null,
              /* code */ 5024,
              /* args */ vecOf<Pinned<Buf>>([name2.clone(), Buf.ofText("object")]),
              valueSpan,
            ),
          );
          break;
        }
        break;
      case ConfigOptionsKindKind.List: {
        const element = kind3.value;
        const items: Lasting<Json[]> | null = jsonAsArray(json);
        if (items === null) {
          out.push(
            new Problem(
              property,
              /* index */ null,
              /* code */ 5024,
              /* args */ vecOf<Pinned<Buf>>([name2.clone(), Buf.ofText("Array")]),
              valueSpan,
            ),
          );
        } else {
          // `convertJsonOptionOfListType`: each element is converted on its own.
          const array = file.initializer(property);
          const kind = file.hir.exprs[array].kind;
          const items2: IdList<ExprId> =
            kind.kind === ExprKindTag.Array && !isParenthesized(file.hir, array) ? kind.value : IdList.default();
          const range = items2.range();
          const all = file.hir.ids;
          const [rangeFrom, to] = range;
          const elements = pinned(new Vec<u32>());
          elements.reserve(Math.max(to - rangeFrom, 0));
          for (let i2 = rangeFrom; i2 < to; i2++) elements.push(exprIdFrom(all[i2]));
          // `commandLineOptionElements`
          const elementName = isText(name2.bytes(), "customConditions")
            ? pinned(Buf.ofText("condition"))
            : isText(name2.bytes(), "plugins")
              ? pinned(Buf.ofText("plugin"))
              : pinned(name2.clone());
          // `convertArrayLiteralExpressionToJson` drops `null`s, so an element's index only counts the other
          // elements. TypeScript still looks up its node with it.
          let nonNullIndex: usize = 0;
          for (let index = 0; index < items.length; index++) {
            const json = items[index];
            const at = nonNullIndex;
            const more = bitOf(!jsonEq(json, { kind: JsonKind.Null }));
            nonNullIndex += more;
            if (
              json.kind === JsonKind.Null ||
              ((element === Element.String || element === Element.FilePath) && json.kind === JsonKind.String) ||
              (element === Element.Object && json.kind === JsonKind.Object)
            )
              continue;
            if (element === Element.Lib && json.kind === JsonKind.String) {
              const lib = json.value;
              if (lib.length === 0 || convertJsonOptionOfEnumType(kind3, lib.bytes()) !== null) continue;
            }
            let code: u32;
            let args: Pinned<Vec<Pinned<Buf>>>;
            if (element === Element.Lib && json.kind === JsonKind.String) {
              let off: usize = 0;
              const allowed: Pulled<Bytes> = new Pulled<Bytes>(
                [],
                (function* (): Generator<Bytes> {
                  for (const item of KEY_LENS_LIBS) {
                    const key = cut(KEY_BLOB_LIBS, off, off + item);
                    off += item;
                    yield key;
                  }
                })(),
              );
              const allowed2 = pinned(new Vec<Bytes>());
              while (!!allowed.has()) allowed2.push(allowed.take());
              const concat2 = pinned(concat(letters("--"), name2.bytes()));
              const buf = pinned(new Buf());
              let isFirst = true;
              for (const item of allowed2.all()) {
                if (!isFirst) buf.addShort(0x27202c27n, 4);
                isFirst = false;
                buf.add(item);
              }
              code = 6046;
              args = vecOf([concat2, concat(letters("'"), buf.bytes(), letters("'"))]);
            } else if (element === Element.String || element === Element.FilePath) {
              code = 5024;
              args = vecOf([elementName.clone(), Buf.ofText("string")]);
            } else if (element === Element.Object) {
              code = 5024;
              args = vecOf([elementName.clone(), Buf.ofText("object")]);
            } else {
              code = 5024;
              args = vecOf([elementName.clone(), Buf.ofText("enum")]);
            }
            out.push(new Problem(property, index, code, args, at < elements.length ? file.span(elements.room[at]) : null));
          }
        }
        break;
      }
      case ConfigOptionsKindKind.OneOf: {
        const now = kind3.first;
        // `getCompilerOptionValueTypeString` is the name of the kind.
        const specified: Bytes | null = jsonAsStr(json);
        if (specified === null) {
          out.push(
            new Problem(
              property,
              /* index */ null,
              /* code */ 5024,
              /* args */ vecOf<Pinned<Buf>>([name2.clone(), Buf.ofText("enum")]),
              valueSpan,
            ),
          );
        } else if (!(specified !== null && specified.length === 0)) {
          if (convertJsonOptionOfEnumType(kind3, specified) === null) {
            const allowed: Pulled<Bytes> = new Pulled<Bytes>(now);
            // `createDiagnosticForInvalidEnumType`
            const allowed2 = pinned(new Vec<Bytes>());
            while (!!allowed.has()) allowed2.push(allowed.take());
            const concat2 = pinned(concat(letters("--"), name2.bytes()));
            const buf = pinned(new Buf());
            let isFirst = true;
            for (const item of allowed2.all()) {
              if (!isFirst) buf.addShort(0x27202c27n, 4);
              isFirst = false;
              buf.add(item);
            }
            out.push(
              new Problem(
                property,
                /* index */ null,
                /* code */ 6046,
                /* args */ vecOf<Pinned<Buf>>([concat2, concat(letters("'"), buf.bytes(), letters("'"))]),
                valueSpan,
              ),
            );
          }
        }
        break;
      }
    }
  }
  return out.moved();
}
