"use on demand";
"use among threads";
import { Member, NONE, Part } from "./table.ts";

/** The values for `[READ]`, `[CALL]` and `[CONSTRUCT]`. */
const KINDS: [[u16, u16, u16], [u16, u16, u16]] = [
  [0, NONE, NONE],
  [NONE, NONE, NONE],
];

const KINDS_TABLE: Lasting<[u16, u16, u16][]> = [KINDS[0], KINDS[1]];

/** The indices in `FEATURES` of the features that need more than a lookup in `globals` and `prototype`. */
export const ACCESSOR_PROPERTIES: usize = 0;

export const ARBITRARY_MODULE_NAMESPACE_NAMES: usize = 1;
export const ARROW_FUNCTIONS: usize = 29;
export const ASYNC_FUNCTIONS: usize = 30;
export const ASYNC_ITERATION: usize = 31;
export const BIGINT: usize = 34;
export const BINARY_NUMERIC_LITERALS: usize = 35;
export const BLOCK_SCOPED_FUNCTIONS: usize = 36;
export const BLOCK_SCOPED_VARIABLES: usize = 37;
export const CLASS_FIELDS: usize = 38;
export const CLASS_STATIC_BLOCK: usize = 39;
export const CLASSES: usize = 40;
export const COMPUTED_PROPERTIES: usize = 41;
export const DEFAULT_PARAMETERS: usize = 45;
export const DESTRUCTURING: usize = 46;
export const DYNAMIC_IMPORT: usize = 47;
export const ERROR_CAUSE: usize = 48;
export const EXPONENTIAL_OPERATORS: usize = 50;
export const EXPORT_NS_FROM: usize = 51;
export const FOR_OF_LOOPS: usize = 52;
export const FUNCTION_DECLARATIONS_IN_IF_STATEMENT_CLAUSES_WITHOUT_BLOCK: usize = 53;
export const GENERATORS: usize = 55;
export const HASHBANG: usize = 57;
export const IMPORT_META: usize = 58;
export const INITIALIZERS_IN_FOR_IN: usize = 59;
export const JSON_SUPERSET: usize = 74;
export const KEYWORD_PROPERTIES: usize = 76;
export const LABELLED_FUNCTION_DECLARATIONS: usize = 77;
export const LEGACY_OBJECT_PROTOTYPE_ACCESSOR_METHODS: usize = 78;
export const LOGICAL_ASSIGNMENT_OPERATORS: usize = 79;
export const MALFORMED_TEMPLATE_LITERALS: usize = 80;
export const MODULES: usize = 99;
export const NEW_TARGET: usize = 100;
export const NULLISH_COALESCING_OPERATORS: usize = 101;
export const NUMERIC_SEPARATORS: usize = 111;
export const OBJECT_SUPER_PROPERTIES: usize = 134;
export const OCTAL_NUMERIC_LITERALS: usize = 136;
export const OPTIONAL_CATCH_BINDING: usize = 137;
export const OPTIONAL_CHAINING: usize = 138;
export const PRIVATE_IN: usize = 139;
export const PROPERTY_SHORTHANDS: usize = 145;
export const REGEXP_D_FLAG: usize = 148;
export const REGEXP_LOOKBEHIND_ASSERTIONS: usize = 149;
export const REGEXP_NAMED_CAPTURE_GROUPS: usize = 150;
export const REGEXP_S_FLAG: usize = 153;
export const REGEXP_U_FLAG: usize = 154;
export const REGEXP_UNICODE_PROPERTY_ESCAPES_2019: usize = 155;
export const REGEXP_UNICODE_PROPERTY_ESCAPES_2020: usize = 156;
export const REGEXP_UNICODE_PROPERTY_ESCAPES_2021: usize = 157;
export const REGEXP_UNICODE_PROPERTY_ESCAPES_2022: usize = 158;
export const REGEXP_UNICODE_PROPERTY_ESCAPES_2023: usize = 159;
export const REGEXP_UNICODE_PROPERTY_ESCAPES: usize = 160;
export const REGEXP_V_FLAG: usize = 161;
export const REGEXP_Y_FLAG: usize = 162;
export const RESIZABLE_AND_GROWABLE_ARRAYBUFFERS: usize = 163;
export const REST_PARAMETERS: usize = 164;
export const REST_SPREAD_PROPERTIES: usize = 165;
export const SHADOW_CATCH_PARAM: usize = 167;
export const SPREAD_ELEMENTS: usize = 169;
export const SUBCLASSING_BUILTINS: usize = 187;
export const TEMPLATE_LITERALS: usize = 190;
export const TOP_LEVEL_AWAIT: usize = 191;
export const TRAILING_COMMAS: usize = 192;
export const TRAILING_FUNCTION_COMMAS: usize = 193;
export const UNICODE_CODEPOINT_ESCAPES: usize = 195;

export function p(first: u16, count: u8): Part {
  return Part.new(first, count);
}

export function esFeatureNames(): string {
  return NAMES;
}

export function esFeatureMembers(): Lasting<Member[]> {
  return MEMBERS;
}

export function esFeatureKinds(): Lasting<[u16, u16, u16][]> {
  return KINDS_TABLE;
}

function m(name: u16, nameLen: u8, kinds: u16, first: u16, count: u8): Member {
  "use inline";
  return Member.new(Part.new(name, nameLen), kinds, Part.new(first, count));
}

const NAMES: string =
  "function-declarations-in-if-statement-clauses-without-blockintl-numberformat-prototype-formatrangetopartsintl-datetimeformat-prototype-formattopartsstring-prototype-iswellformed-towellformedintl-datetimeformat-prototype-formatrangeintl-numberformat-prototype-formattopartslegacy-object-prototype-accessor-methodsarray-prototype-findlast-findlastindexintl-pluralrules-prototype-selectrangeregexp-unicode-property-escapes-2019regexp-unicode-property-escapes-2020regexp-unicode-property-escapes-2021regexp-unicode-property-escapes-2022regexp-unicode-property-escapes-2023resizable-and-growable-arraybuffersstring-prototype-trimleft-trimrightstring-prototype-trimstart-trimendarbitrary-module-namespace-namesobject-getownpropertydescriptorsstring-prototype-padstart-padenddate-prototype-getyear-setyearlabelled-function-declarationslogical-assignment-operatorsnullish-coalescing-operatorsobject-getownpropertysymbolsregexp-lookbehind-assertionsstring-prototype-codepointatsymbol-prototype-descriptionarray-prototype-lastindexofarray-prototype-reducerightmalformed-template-literalsregexp-named-capture-groupsstring-prototype-replaceallstring-prototype-startswitharray-prototype-copywithinarray-prototype-toreverseddate-prototype-togmtstringobject-getownpropertynamesstring-create-html-methodsstring-prototype-normalizearray-prototype-findindexarray-prototype-tosplicedarray-string-prototype-atgetOwnPropertyDescriptorspromise-prototype-finallystring-prototype-endswithstring-prototype-includesstring-prototype-matchalltrailingCommasInFunctionsunicode-codepoint-escapesarray-prototype-includesarray-prototype-tosortedintl-getcanonicallocalesobject-preventextensionsregexp-prototype-compiletrailing-function-commasarray-prototype-entriesarray-prototype-foreacharray-prototype-indexofbinary-numeric-literalsfunction-prototype-bindintl-relativetimeformatobject-definepropertiesobject-super-propertiesregexpUnicodePropertiesstring-prototype-repeatstring-prototype-substrunicodeCodePointEscapesarray-prototype-filterarray-prototype-valuesblock-scoped-functionsblock-scoped-variablesinitializers-in-for-inintl-supportedvaluesofoctal-numeric-literalsoptional-catch-bindingregexp-prototype-flagsrest-spread-properties>=13.12.0 || ^12.17.0array-prototype-everyexponential-operatorsgetOwnPropertySymbolsnumber-maxsafeintegernumber-minsafeintegerobject-definepropertyobject-getprototypeofobject-setprototypeofpromise-withresolvers>=12.1.0 || ^10.16.0>=17.2.0 || ^16.14.0>=19.1.0 || ^18.13.0FinalizationRegistry^12.17.0 || >=13.2.0array-prototype-fillarray-prototype-flatarray-prototype-keysarray-prototype-somearray-prototype-withnumber-issafeintegerstring-fromcodepointsubclassing-builtinsIntl.DateTimeFormataccessor-propertiesarray-prototype-mapcomputed-propertiesgetCanonicalLocalesgetOwnPropertyNamesobject-isextensiblepromise-all-settledproperty-shorthandsshared-array-bufferRelativeTimeFormatclass-static-blockdefault-parametersformatRangeToPartskeyword-propertiesnumeric-separatorsobject-fromentriesobject-map-groupbyshadow-catch-paramIntl.NumberFormatSharedArrayBufferUint8ClampedArrayatomics-waitasyncintl-displaynamesnumber-parsefloatoptional-chainingpreventExtensionssupportedValuesOfIntl.PluralRulesMAX_SAFE_INTEGERMIN_SAFE_INTEGERdefinePropertiesnumber-isintegerregexpLookbehindarrow-functionsasync-functionsasync-iterationescape-unescapeintl-listformatnumber-isfinitenumber-parseintobject-isfrozenobject-issealedrest-parametersspread-elementstop-level-awaittrailing-commasAggregateErrorBigUint64ArraydefinePropertydynamic-importexport-ns-fromgetPrototypeOfintl-segmenternumber-epsilonobject-entriessetPrototypeOfBigInt64Arrayarray-isarraydestructuringfindLastIndexformatToPartsfromCodePointisSafeIntegerjson-supersetmaxByteLengthobject-assignobject-createobject-freezeobject-hasownobject-valuesregexp-d-flagregexp-s-flagregexp-u-flagregexp-v-flagregexp-y-flagwithResolversDisplayNamesFloat32ArrayFloat64Arrayclass-fieldsfor-of-loopsisExtensibleisWellFormednumber-isnantoWellFormedtyped-arraysUint16ArrayUint32ArraycodePointAterror-causefromEntriesglobal-thisimport-metaintl-localelastIndexOfmath-froundobject-keysobject-sealpromise-anyreduceRightselectRangetoGMTStringInt16ArrayInt32ArrayListFormatUint8ArrayallSettledarray-fromcopyWithingeneratorsglobalThismath-acoshmath-asinhmath-atanhmath-clz32math-expm1math-hypotmath-log10math-log1pmath-truncnew-targetnew.targetparseFloatprivate-inreplaceAllstartsWithstring-rawtoReversed>=16.11.0>=22.11.0Int8ArraySegmenterfindIndexfontcolorisIntegermath-cbrtmath-coshmath-imulmath-log2math-signmath-sinhmath-tanhtoSplicedtrimRighttrimStartwaitAsync>=0.10.0>=0.12.0>=10.0.0>=10.4.0>=10.9.0>=11.0.0>=12.0.0>=12.5.0>=12.9.0>=14.0.0>=14.6.0>=14.8.0>=15.0.0>=16.0.0>=16.4.0>=16.6.0>=16.9.0>=18.0.0>=19.0.0>=20.0.0>=21.0.0>=8.10.0DataViewarray-ofdate-nowendsWithfontsizehashbangisFiniteisFrozenisSealedmatchAllpadStartparseInttoSortedtrimLeftweak-mapweak-setweakrefs>=4.0.0>=5.0.0>=6.0.0>=7.0.0>=7.6.0>=8.0.0>=8.3.0AtomicsEPSILONPromiseReflectWeakMapWeakRefWeakSetclassesflatMapforEachgetYeargroupByindexOfisArrayitalicsmodulesreflectregexpSregexpYsetYeartrimEndObjectRegExpanchorbiginthasOwnpadEndresizestrikeProxyblinkfixedisNaNproxysmallJSONMathbold";

const MEMBERS: Lasting<Member[]> = [
  m(2641, 4, 0, 0, 0),
  m(3049, 5, 1, 0, 1),
  m(5040, 7, 0, 0, 0),
  m(3049, 5, 1, 2, 1),
  m(1021, 2, 0, 0, 0),
  m(3049, 5, 1, 4, 1),
  m(4226, 10, 1, 0, 0),
  m(3049, 5, 1, 6, 1),
  m(1724, 7, 1, 0, 0),
  m(3049, 5, 1, 8, 1),
  m(2241, 5, 1, 0, 0),
  m(3049, 5, 1, 10, 1),
  m(2530, 4, 1, 0, 0),
  m(3049, 5, 1, 12, 1),
  m(2000, 6, 1, 0, 0),
  m(3049, 5, 1, 14, 1),
  m(328, 4, 1, 0, 0),
  m(3049, 5, 1, 16, 1),
  m(4462, 9, 1, 0, 0),
  m(3049, 5, 1, 18, 1),
  m(3649, 8, 1, 0, 0),
  m(3649, 13, 1, 0, 0),
  m(3049, 5, 1, 20, 2),
  m(4444, 9, 1, 20, 2),
  m(4196, 10, 1, 20, 2),
  m(3060, 17, 1, 20, 2),
  m(4166, 10, 1, 20, 2),
  m(3990, 11, 1, 20, 2),
  m(4176, 10, 1, 20, 2),
  m(4001, 11, 1, 20, 2),
  m(3882, 12, 1, 20, 2),
  m(3894, 12, 1, 20, 2),
  m(3610, 13, 1, 20, 2),
  m(3484, 14, 1, 20, 2),
  m(2550, 4, 1, 0, 0),
  m(5005, 7, 1, 0, 0),
  m(3049, 5, 1, 34, 2),
  m(5012, 7, 1, 0, 0),
  m(3049, 5, 1, 37, 1),
  m(1481, 8, 1, 0, 0),
  m(3049, 5, 1, 39, 1),
  m(4444, 9, 1, 39, 1),
  m(4196, 10, 1, 39, 1),
  m(3060, 17, 1, 39, 1),
  m(4166, 10, 1, 39, 1),
  m(3990, 11, 1, 39, 1),
  m(4176, 10, 1, 39, 1),
  m(4001, 11, 1, 39, 1),
  m(3882, 12, 1, 39, 1),
  m(3894, 12, 1, 39, 1),
  m(3610, 13, 1, 39, 1),
  m(3484, 14, 1, 39, 1),
  m(5033, 7, 1, 0, 0),
  m(3049, 5, 1, 52, 1),
  m(2570, 4, 1, 0, 0),
  m(3049, 5, 1, 54, 1),
  m(4078, 11, 1, 0, 0),
  m(3049, 5, 1, 56, 1),
  m(2728, 3, 1, 0, 0),
  m(3049, 5, 1, 58, 1),
  m(1039, 6, 1, 0, 0),
  m(3049, 5, 1, 60, 1),
  m(4133, 11, 1, 0, 0),
  m(3049, 5, 1, 62, 1),
  m(2590, 4, 1, 0, 0),
  m(3049, 5, 1, 64, 1),
  m(4416, 10, 1, 0, 0),
  m(3049, 5, 1, 66, 1),
  m(4444, 9, 1, 66, 1),
  m(4196, 10, 1, 66, 1),
  m(3060, 17, 1, 66, 1),
  m(4166, 10, 1, 66, 1),
  m(3990, 11, 1, 66, 1),
  m(4176, 10, 1, 66, 1),
  m(4001, 11, 1, 66, 1),
  m(3882, 12, 1, 66, 1),
  m(3894, 12, 1, 66, 1),
  m(3610, 13, 1, 66, 1),
  m(3484, 14, 1, 66, 1),
  m(4860, 8, 1, 0, 0),
  m(3049, 5, 1, 79, 1),
  m(4444, 9, 1, 79, 1),
  m(4196, 10, 1, 79, 1),
  m(3060, 17, 1, 79, 1),
  m(4166, 10, 1, 79, 1),
  m(3990, 11, 1, 79, 1),
  m(4176, 10, 1, 79, 1),
  m(4001, 11, 1, 79, 1),
  m(3882, 12, 1, 79, 1),
  m(3894, 12, 1, 79, 1),
  m(3610, 13, 1, 79, 1),
  m(3484, 14, 1, 79, 1),
  m(4552, 9, 1, 0, 0),
  m(3049, 5, 1, 92, 1),
  m(2022, 6, 1, 0, 0),
  m(3049, 5, 1, 94, 1),
  m(46, 4, 1, 0, 0),
  m(3049, 5, 1, 96, 1),
  m(4444, 9, 1, 96, 1),
  m(4196, 10, 1, 96, 1),
  m(3060, 17, 1, 96, 1),
  m(4166, 10, 1, 96, 1),
  m(3990, 11, 1, 96, 1),
  m(4176, 10, 1, 96, 1),
  m(4001, 11, 1, 96, 1),
  m(3882, 12, 1, 96, 1),
  m(3894, 12, 1, 96, 1),
  m(3610, 13, 1, 96, 1),
  m(3484, 14, 1, 96, 1),
  m(15, 2, 1, 0, 0),
  m(3049, 5, 1, 109, 1),
  m(0x1040, 6, 1, 109, 1),
  m(4444, 9, 1, 109, 1),
  m(4196, 10, 1, 109, 1),
  m(3060, 17, 1, 109, 1),
  m(4166, 10, 1, 109, 1),
  m(3990, 11, 1, 109, 1),
  m(4176, 10, 1, 109, 1),
  m(4001, 11, 1, 109, 1),
  m(3882, 12, 1, 109, 1),
  m(3894, 12, 1, 109, 1),
  m(3610, 13, 1, 109, 1),
  m(3484, 14, 1, 109, 1),
  m(4579, 9, 0, 0, 0),
  m(4949, 7, 1, 123, 1),
  m(4949, 7, 0, 0, 0),
  m(3610, 6, 0, 0, 0),
  m(3610, 13, 0, 0, 0),
  m(3484, 14, 0, 0, 0),
  m(4785, 3, 0, 0, 0),
  m(2679, 4, 1, 129, 1),
  m(5019, 7, 1, 0, 0),
  m(5082, 7, 1, 0, 0),
  m(2679, 4, 1, 131, 2),
  m(4155, 11, 1, 0, 0),
  m(2679, 4, 1, 134, 1),
  m(412, 6, 0, 0, 0),
  m(3327, 8, 0, 0, 0),
  m(1819, 4, 1, 0, 0),
  m(1530, 8, 1, 138, 1),
  m(4246, 10, 0, 0, 0),
  m(2918, 11, 1, 0, 0),
  m(2674, 19, 1, 141, 1),
  m(3662, 13, 1, 0, 0),
  m(2674, 19, 1, 143, 1),
  m(3870, 12, 0, 0, 0),
  m(2674, 4, 1, 145, 1),
  m(2750, 19, 0, 0, 0),
  m(2674, 4, 1, 147, 1),
  m(4186, 10, 0, 0, 0),
  m(2674, 4, 1, 149, 1),
  m(2762, 6, 0, 0, 0),
  m(2674, 4, 1, 151, 1),
  m(3026, 17, 1, 141, 1),
  m(2918, 18, 1, 0, 0),
  m(3026, 17, 1, 154, 1),
  m(3026, 17, 1, 143, 1),
  m(4144, 11, 1, 0, 0),
  m(3179, 16, 1, 157, 1),
  m(3184, 11, 0, 0, 0),
  m(2674, 4, 1, 159, 1),
  m(2864, 18, 0, 0, 0),
  m(2674, 4, 1, 161, 1),
  m(4453, 9, 0, 0, 0),
  m(2674, 4, 1, 163, 1),
  m(3162, 17, 0, 0, 0),
  m(2674, 4, 1, 165, 1),
  m(5174, 4, 0, 0, 0),
  m(4981, 3, 0, 0, 0),
  m(4261, 5, 0, 0, 0),
  m(5178, 4, 1, 169, 1),
  m(4271, 5, 0, 0, 0),
  m(5178, 4, 1, 171, 1),
  m(4281, 5, 0, 0, 0),
  m(5178, 4, 1, 173, 1),
  m(4494, 4, 0, 0, 0),
  m(5178, 4, 1, 175, 1),
  m(4291, 5, 0, 0, 0),
  m(5178, 4, 1, 177, 1),
  m(4262, 4, 0, 0, 0),
  m(5178, 4, 1, 179, 1),
  m(4301, 5, 0, 0, 0),
  m(5178, 4, 1, 181, 1),
  m(4094, 6, 0, 0, 0),
  m(5178, 4, 1, 183, 1),
  m(4311, 5, 0, 0, 0),
  m(5178, 4, 1, 185, 1),
  m(4512, 4, 0, 0, 0),
  m(5178, 4, 1, 187, 1),
  m(4321, 5, 0, 0, 0),
  m(5178, 4, 1, 189, 1),
  m(4331, 5, 0, 0, 0),
  m(5178, 4, 1, 191, 1),
  m(4521, 4, 0, 0, 0),
  m(5178, 4, 1, 193, 1),
  m(838, 4, 0, 0, 0),
  m(5178, 4, 1, 195, 1),
  m(4272, 4, 0, 0, 0),
  m(5178, 4, 1, 197, 1),
  m(4282, 4, 0, 0, 0),
  m(5178, 4, 1, 199, 1),
  m(4341, 5, 0, 0, 0),
  m(5178, 4, 1, 201, 1),
  m(4356, 10, 1, 0, 0),
  m(4956, 7, 0, 0, 0),
  m(3031, 6, 1, 204, 1),
  m(4812, 8, 0, 0, 0),
  m(3031, 6, 1, 206, 1),
  m(4480, 9, 0, 0, 0),
  m(3031, 6, 1, 208, 1),
  m(5159, 5, 0, 0, 0),
  m(3031, 6, 1, 210, 1),
  m(3688, 13, 0, 0, 0),
  m(3031, 6, 1, 212, 1),
  m(3195, 16, 0, 0, 0),
  m(3031, 6, 1, 214, 1),
  m(3211, 16, 0, 0, 0),
  m(3031, 6, 1, 216, 1),
  m(4366, 10, 0, 0, 0),
  m(3031, 6, 1, 218, 1),
  m(4852, 8, 0, 0, 0),
  m(3031, 6, 1, 220, 1),
  m(836, 6, 0, 0, 0),
  m(5096, 6, 1, 222, 1),
  m(1269, 6, 0, 0, 0),
  m(5096, 6, 1, 224, 1),
  m(3227, 16, 0, 0, 0),
  m(5096, 6, 1, 226, 1),
  m(3498, 14, 0, 0, 0),
  m(5096, 6, 1, 228, 1),
  m(1724, 7, 0, 0, 0),
  m(5096, 6, 1, 230, 1),
  m(3760, 6, 0, 0, 0),
  m(5096, 6, 1, 232, 1),
  m(4034, 11, 0, 0, 0),
  m(5096, 6, 1, 234, 1),
  m(1389, 24, 0, 0, 0),
  m(5096, 6, 1, 236, 1),
  m(1389, 25, 0, 0, 0),
  m(5096, 6, 1, 238, 1),
  m(2769, 19, 0, 0, 0),
  m(5096, 6, 1, 240, 1),
  m(2267, 21, 0, 0, 0),
  m(5096, 6, 1, 242, 1),
  m(3540, 14, 0, 0, 0),
  m(5096, 6, 1, 244, 1),
  m(0x1400, 6, 0, 0, 0),
  m(5096, 6, 1, 246, 1),
  m(165, 2, 0, 0, 0),
  m(5096, 6, 1, 248, 1),
  m(3930, 12, 0, 0, 0),
  m(5096, 6, 1, 250, 1),
  m(4820, 8, 0, 0, 0),
  m(5096, 6, 1, 252, 1),
  m(4828, 8, 0, 0, 0),
  m(5096, 6, 1, 254, 1),
  m(2570, 4, 0, 0, 0),
  m(5096, 6, 1, 0x100, 1),
  m(5026, 7, 0, 0, 0),
  m(5096, 6, 1, 0x102, 1),
  m(4981, 3, 1, 0x102, 1),
  m(3145, 17, 0, 0, 0),
  m(5096, 6, 1, 261, 1),
  m(3404, 4, 0, 0, 0),
  m(5096, 6, 1, 263, 1),
  m(3596, 14, 0, 0, 0),
  m(5096, 6, 1, 265, 1),
  m(2022, 6, 0, 0, 0),
  m(5096, 6, 1, 267, 1),
  m(4206, 10, 0, 0, 0),
  m(4963, 7, 1, 269, 1),
  m(4130, 3, 0, 0, 0),
  m(3470, 14, 0, 0, 0),
  m(4963, 7, 1, 271, 1),
  m(1432, 7, 1, 0, 0),
  m(4963, 7, 1, 274, 1),
  m(3857, 13, 0, 0, 0),
  m(4963, 7, 1, 276, 1),
  m(4963, 7, 0, 0, 0),
  m(5144, 5, 0, 0, 0),
  m(4970, 7, 0, 0, 0),
  m(3259, 16, 1, 0, 0),
  m(1677, 7, 1, 0, 0),
  m(5102, 6, 1, 282, 1),
  m(2177, 5, 1, 0, 0),
  m(5102, 6, 1, 284, 1),
  m(5068, 7, 1, 0, 0),
  m(1892, 7, 1, 0, 0),
  m(1892, 23, 1, 0, 0),
  m(5075, 7, 1, 0, 0),
  m(3714, 13, 1, 0, 0),
  m(568, 9, 1, 0, 0),
  m(5132, 6, 1, 0, 0),
  m(582, 4, 1, 0, 0),
  m(582, 8, 1, 0, 0),
  m(3714, 13, 1, 0, 0),
  m(3049, 11, 1, 290, 3),
  m(3043, 17, 1, 293, 3),
  m(4209, 3, 0, 0, 0),
  m(3043, 17, 0, 0, 0),
  m(5108, 6, 1, 0, 0),
  m(5114, 3, 1, 0, 0),
  m(5149, 5, 1, 0, 0),
  m(5182, 4, 1, 0, 0),
  m(5154, 5, 1, 0, 0),
  m(4471, 9, 1, 0, 0),
  m(4796, 8, 1, 0, 0),
  m(5047, 7, 1, 0, 0),
  m(5150, 4, 1, 0, 0),
  m(5169, 5, 1, 0, 0),
  m(5138, 6, 1, 0, 0),
  m(1955, 3, 1, 0, 0),
  m(1876, 3, 1, 0, 0),
  m(0x1040, 6, 1, 300, 13),
  m(3675, 13, 0, 0, 0),
  m(0x1040, 6, 1, 314, 1),
  m(4012, 11, 1, 0, 0),
  m(0x1040, 6, 1, 316, 1),
  m(4788, 8, 1, 0, 0),
  m(0x1040, 6, 1, 318, 1),
  m(0x1040, 6, 1, 39, 1),
  m(3942, 12, 1, 0, 0),
  m(3966, 12, 1, 0, 0),
  m(0x1040, 6, 1, 321, 2),
  m(4836, 8, 1, 0, 0),
  m(0x1040, 6, 1, 324, 1),
  m(1305, 9, 1, 0, 0),
  m(0x1040, 6, 1, 326, 1),
  m(5126, 6, 1, 0, 0),
  m(4844, 8, 1, 0, 0),
  m(0x1040, 6, 1, 328, 2),
  m(1932, 6, 1, 0, 0),
  m(0x1040, 6, 1, 331, 1),
  m(4386, 10, 1, 0, 0),
  m(0x1040, 6, 1, 333, 1),
  m(4396, 10, 1, 0, 0),
  m(0x1040, 6, 1, 335, 1),
  m(1955, 6, 1, 0, 0),
  m(0x1040, 6, 1, 337, 1),
  m(620, 4, 1, 0, 0),
  m(0x1040, 6, 1, 339, 1),
  m(4868, 8, 1, 0, 0),
  m(4561, 9, 1, 0, 0),
  m(0x1040, 6, 1, 341, 2),
  m(5089, 7, 1, 0, 0),
  m(4570, 9, 1, 0, 0),
  m(0x1040, 6, 1, 344, 2),
  m(4413, 3, 0, 0, 0),
  m(0x1040, 6, 1, 347, 1),
  m(985, 11, 1, 0, 0),
  m(2281, 6, 1, 349, 1),
  m(2281, 6, 0, 0, 0),
  m(1514, 25, 1, 0, 0),
  m(4444, 9, 0, 0, 0),
  m(4196, 10, 0, 0, 0),
  m(3060, 17, 0, 0, 0),
  m(4166, 10, 0, 0, 0),
  m(3990, 11, 0, 0, 0),
  m(4176, 10, 0, 0, 0),
  m(4001, 11, 0, 0, 0),
  m(3882, 12, 0, 0, 0),
  m(3894, 12, 0, 0, 0),
  m(4764, 8, 0, 0, 0),
  m(1961, 23, 1, 0, 0),
  m(4977, 7, 0, 0, 0),
  m(4991, 7, 0, 0, 0),
  m(2474, 20, 0, 0, 0),
  m(4984, 7, 0, 0, 0),
];

/**
 * For each year from 2019: the `Script` values and binary properties that `\p{..}` has supported since
 * that year. Sorted.
 */
export const UNICODE_PROPERTIES: [
  [Lasting<string[]>, Lasting<string[]>],
  [Lasting<string[]>, Lasting<string[]>],
  [Lasting<string[]>, Lasting<string[]>],
  [Lasting<string[]>, Lasting<string[]>],
  [Lasting<string[]>, Lasting<string[]>],
] = [
  [
    [
      "Dogr",
      "Dogra",
      "Gong",
      "Gunjala_Gondi",
      "Hanifi_Rohingya",
      "Maka",
      "Makasar",
      "Medefaidrin",
      "Medf",
      "Old_Sogdian",
      "Rohg",
      "Sogd",
      "Sogdian",
      "Sogo",
    ],
    ["Extended_Pictographic"],
  ],
  [["Elym", "Elymaic", "Hmnp", "Nand", "Nandinagari", "Nyiakeng_Puachue_Hmong", "Wancho", "Wcho"], []],
  [
    ["Chorasmian", "Chrs", "Diak", "Dives_Akuru", "Khitan_Small_Script", "Kits", "Yezi", "Yezidi"],
    ["EBase", "EComp", "EMod", "EPres", "ExtPict"],
  ],
  [["Cpmn", "Cypro_Minoan", "Old_Uyghur", "Ougr", "Tangsa", "Tnsa", "Toto", "Vith", "Vithkuqi"], []],
  [["Hrkt", "Katakana_Or_Hiragana", "Kawi", "Nag_Mundari", "Nagm", "Unknown", "Zzzz"], []],
];
