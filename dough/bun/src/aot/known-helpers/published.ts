"use on demand";
"use among threads";
import { PublishedFunction, type Reference, ReferenceKind } from "../known-helpers.ts";

const HELPER_TABLE: Inline<Lasting<Helper[]>, 95> = [
  0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 5, 5, 3, 3, 4, 4, 3, 6, 7, 8, 8, 8, 8, 9, 10, 3, 4, 11, 12, 13, 14, 15, 16, 17, 17, 18, 18, 18,
  18, 18, 18, 19, 20, 21, 21, 21, 21, 21, 21, 22, 22, 22, 22, 22, 23, 24, 25, 26, 26, 27, 28, 28, 29, 29, 29, 30, 31, 32, 32, 33, 33, 33,
  33, 34, 35, 36, 37, 38, 38, 38, 38, 39, 39, 40, 41, 42, 43, 44, 45, 46, 47,
];

export const enum Helper {
  ExportStar,
  ExportStarInLine,
  CreateBinding,
  ClassPrivateFieldGet,
  ClassPrivateFieldSet,
  ClassPrivateFieldIn,
  AssertClassBrand,
  CheckPrivateRedeclaration,
  PrivateElementAdd,
  PrivateGetterCall,
  PrivateSetterCall,
  ClassExtractFieldDescriptor,
  ClassApplyDescriptorGet,
  ClassApplyDescriptorSet,
  PrivateAccessCheck,
  PrivateWrapper,
  ThrowTypeError,
  MarkAsModule,
  Export,
  ExportSetter,
  ReturnValue,
  CommonJs,
  Esm,
  Require,
  CopyProperties,
  ToCommonJs,
  ToEsModule,
  ReExport,
  SetModuleDefault,
  ImportStar,
  WildcardCache,
  ImportDefault,
  DefineProperties,
  CreateClass,
  ToPropertyKey,
  ToPrimitive,
  Typeof,
  DefineNormalProperty,
  PublicField,
  PossibleConstructorReturn,
  AssertThisInitialized,
  CallSuper,
  ClassCallCheck,
  CreateSuper,
  GetPrototypeOf,
  IsNativeReflectConstruct,
  HasOwn,
  Assign,
}

const EXTRACT_FIELD_DESCRIPTOR: [string, Reference] = [
  "_classExtractFieldDescriptor",
  { kind: ReferenceKind.Helper, value: Helper.ClassExtractFieldDescriptor },
];

const APPLY_DESCRIPTOR_GET: [string, Reference] = [
  "_classApplyDescriptorGet",
  { kind: ReferenceKind.Helper, value: Helper.ClassApplyDescriptorGet },
];

const PUBLISHED_FUNCTIONS_TABLE: Lasting<[string, Reference][]> = [EXTRACT_FIELD_DESCRIPTOR, APPLY_DESCRIPTOR_GET];

const APPLY_DESCRIPTOR_SET: [string, Reference] = [
  "_classApplyDescriptorSet",
  { kind: ReferenceKind.Helper, value: Helper.ClassApplyDescriptorSet },
];

const PUBLISHED_FUNCTIONS_TABLE_2: Lasting<[string, Reference][]> = [EXTRACT_FIELD_DESCRIPTOR, APPLY_DESCRIPTOR_SET];
const PRIVATE_SET: [string, Reference] = ["__privateSet", { kind: ReferenceKind.Helper, value: Helper.ClassPrivateFieldSet }];
const PRIVATE_GET: [string, Reference] = ["__privateGet", { kind: ReferenceKind.Helper, value: Helper.ClassPrivateFieldGet }];
const PUBLISHED_FUNCTIONS_TABLE_3: Lasting<[string, Reference][]> = [PRIVATE_SET, PRIVATE_GET];

const GET_OWN_PROPERTY_NAMES: [string, Reference] = [
  "__getOwnPropNames",
  { kind: ReferenceKind.Global, value: ["Object", "getOwnPropertyNames"] },
];

const HAS_OWN_PROPERTY: [string, Reference] = [
  "__hasOwnProp",
  { kind: ReferenceKind.Global, value: ["Object", "prototype", "hasOwnProperty"] },
];

const DEFINE_PROPERTY: [string, Reference] = ["__defProp", { kind: ReferenceKind.Global, value: ["Object", "defineProperty"] }];

const GET_OWN_PROPERTY_DESCRIPTOR: [string, Reference] = [
  "__getOwnPropDesc",
  { kind: ReferenceKind.Global, value: ["Object", "getOwnPropertyDescriptor"] },
];

const PUBLISHED_FUNCTIONS_TABLE_4: Lasting<[string, Reference][]> = [
  GET_OWN_PROPERTY_NAMES,
  HAS_OWN_PROPERTY,
  DEFINE_PROPERTY,
  GET_OWN_PROPERTY_DESCRIPTOR,
];

const COPY_PROPERTIES: [string, Reference] = ["__copyProps", { kind: ReferenceKind.Helper, value: Helper.CopyProperties }];
const PUBLISHED_FUNCTIONS_TABLE_5: Lasting<[string, Reference][]> = [COPY_PROPERTIES, DEFINE_PROPERTY];
const CREATE: [string, Reference] = ["__create", { kind: ReferenceKind.Global, value: ["Object", "create"] }];
const GET_PROTOTYPE_OF: [string, Reference] = ["__getProtoOf", { kind: ReferenceKind.Global, value: ["Object", "getPrototypeOf"] }];
const PUBLISHED_FUNCTIONS_TABLE_6: Lasting<[string, Reference][]> = [CREATE, GET_PROTOTYPE_OF, COPY_PROPERTIES, DEFINE_PROPERTY];

const PUBLISHED_FUNCTIONS_TABLE_7: Lasting<[string, Reference][]> = [
  CREATE,
  GET_PROTOTYPE_OF,
  COPY_PROPERTIES,
  HAS_OWN_PROPERTY,
  DEFINE_PROPERTY,
];

export const enum Shape {
  ExportStarBindsNamesTheTargetLacks,
  ExportStarOfKeysIfMissing,
  ExportStarInlineIfMissing,
  ExportStarInline,
  ExportStarInlineIfUnlisted,
  ExportStarInLineDefinesGettersForNamesThatDiffer,
  ExportStarInlineIfDifferent,
  CreateBindingDefinesGetter,
  CreateBindingReusesDescriptor,
  CreateBindingCopiesValue,
  ClassPrivateFieldGetFromWeakMap,
  ClassPrivateFieldGetByKind,
  ClassPrivateFieldSetInWeakMap,
  ClassPrivateFieldSetByKind,
  ClassPrivateFieldInAsksStateOrComparesConstructor,
  ClassPrivateFieldInAsksState,
  ClassPrivateFieldGetOfBrandedReceiver,
  ClassPrivateFieldGetOrGetterCall,
  ClassPrivateFieldSetOfBrandedReceiver,
  ClassPrivateFieldSetOrSetterCall,
  ClassPrivateMethodOfReceiver,
  AssertClassBrandAnswersReceiverOrMember,
  CheckPrivateRedeclarationThrows,
  PrivateFieldAddSetsEntry,
  PrivateMethodAddAddsEntry,
  PrivateElementAddAnswersCollection,
  PrivateElementAddAnswersNothing,
  PrivateGetterCallOfBrandedReceiver,
  PrivateSetterCallOfBrandedReceiver,
  ClassPrivateFieldGetByDescriptor,
  ClassPrivateFieldSetByDescriptor,
  ClassExtractFieldDescriptorAnswersEntry,
  ClassApplyDescriptorGetAnswersValue,
  ClassApplyDescriptorSetStoresValue,
  PrivateAccessCheckThrows,
  PrivateWrapperOfAccessors,
  ThrowTypeErrorThrowsMessage,
  MarkAsModuleDefinesFlag,
  MarkAsModuleWithTag,
  ExportDefinesGetters,
  ExportGettersOfLiteral,
  ExportGettersIfMissing,
  ExportMarksModuleAndDefinesGetters,
  ExportDefinesGettersAndSettersOfTheLastName,
  ExportDefinesGettersAndBoundSetters,
  ExportSetterStoresBoundReturnValue,
  ReturnValueReturnsArgument,
  CommonJsRunsCallbackOnce,
  CommonJsRunsCallbackOnceThenDropsIt,
  CommonJsRunsFirstKeyOnce,
  CommonJsRunsFirstOwnNameOnce,
  CommonJsRunsFirstOwnNameOnceThenDropsIt,
  CommonJsRunsFirstOwnNameAgainAfterThrow,
  EsmRunsFunctionOnce,
  EsmRunsFunctionOnceRethrows,
  EsmRunsFirstKeyOnce,
  EsmRunsFirstOwnNameOnce,
  EsmRunsFirstOwnNameOnceRethrows,
  RequireFactoryPrefersRequire,
  CopyPropertiesDefinesGettersForOwnNamesTheTargetLacks,
  ToCommonJsCopiesOntoNewMarkedObject,
  ToEsModuleShowsUnmarkedValueAsDefault,
  ToEsModuleShowsValueWithoutDefaultAsDefault,
  ReExportCopiesAllButDefault,
  SetModuleDefaultDefinesValue,
  SetModuleDefaultStoresValue,
  ImportStarAnswersMarkedValueOrBindsItsEnumerableNames,
  ImportStarAnswersMarkedValueOrBindsItsOwnNames,
  ImportStarMarkedOrCopied,
  WildcardCacheReturnsMap,
  ImportDefaultAnswersMarkedValueOrWrapsIt,
  DefinePropertiesOfDescriptors,
  DefinePropertiesOfDescriptorsUnderConvertedKeys,
  CreateClassDefinesBothSides,
  CreateClassDefinesBothSidesAndLocksPrototype,
  CreateClassDefinesPrototype,
  CreateClassDefinesAndLocksPrototype,
  ToPropertyKeyAnswersSymbolOrText,
  ToPrimitiveAsksMethodOfObject,
  TypeofAnswersSymbolForSymbols,
  DefineNormalPropertyDefinesWhatIsThereAndStoresWhatIsNot,
  PublicFieldAnswersValue,
  PublicFieldAnswersWhatDefiningAnswers,
  PublicFieldReturnsObject,
  PublicFieldWithConvertedKey,
  PossibleConstructorReturnOrThis,
  PossibleConstructorReturnChecked,
  AssertThisInitializedReturnsThis,
  CallSuperConstructsParent,
  ClassCallCheckByInstanceOf,
  CreateSuperConstructsParent,
  GetPrototypeOfReplacesItself,
  IsNativeReflectConstructByTrial,
  HasOwnByObjectPrototype,
  AssignReplacesItself,
}

export function shapeReplacesItself(self: Shape): boolean {
  "use inline";
  if (self === Shape.TypeofAnswersSymbolForSymbols || self === Shape.AssignReplacesItself) return true;
  return false;
}

export function shapeHelper(self: Shape): Helper {
  return HELPER_TABLE[self];
}

const WILDCARD_CACHE: [string, Reference] = ["_getRequireWildcardCache", { kind: ReferenceKind.Helper, value: Helper.WildcardCache }];
const DEFINE_NORMAL_PROPERTY: [string, Reference] = ["__defNormalProp", { kind: ReferenceKind.Helper, value: Helper.DefineNormalProperty }];
const ASSERT_CLASS_BRAND: [string, Reference] = ["_assertClassBrand", { kind: ReferenceKind.Helper, value: Helper.AssertClassBrand }];

const CHECK_PRIVATE_REDECLARATION: [string, Reference] = [
  "_checkPrivateRedeclaration",
  { kind: ReferenceKind.Helper, value: Helper.CheckPrivateRedeclaration },
];

const ACCESS_CHECK: [string, Reference] = ["__accessCheck", { kind: ReferenceKind.Helper, value: Helper.PrivateAccessCheck }];
const TYPE_ERROR: [string, Reference] = ["__typeError", { kind: ReferenceKind.Helper, value: Helper.ThrowTypeError }];

export const PUBLISHED_FUNCTIONS: Lasting<PublishedFunction[]> = [
  new PublishedFunction(
    Shape.AssertClassBrandAnswersReceiverOrMember,
    'function(e, t, n) {\nif ("function" == typeof e ? e === t : e.has(t)) return arguments.length < 3 ? t : n;\nthrow new TypeError("Private element is not present on this object");\n}',
    [],
  ),
  new PublishedFunction(
    Shape.AssertClassBrandAnswersReceiverOrMember,
    'function(brand, receiver, returnValue) {\nif (typeof brand === "function" ? brand === receiver : brand.has(receiver)) {\nreturn arguments.length < 3 ? receiver : returnValue;\n}\nthrow new TypeError("Private element is not present on this object");\n}',
    [],
  ),
  new PublishedFunction(
    Shape.CheckPrivateRedeclarationThrows,
    'function(e, t) {\nif (t.has(e)) throw new TypeError("Cannot initialize the same private elements twice on an object");\n}',
    [],
  ),
  new PublishedFunction(Shape.PrivateFieldAddSetsEntry, "function(e, t, a) {\n_checkPrivateRedeclaration(e, t), t.set(e, a);\n}", [
    CHECK_PRIVATE_REDECLARATION,
  ]),
  new PublishedFunction(Shape.PrivateMethodAddAddsEntry, "function(e, a) {\n_checkPrivateRedeclaration(e, a), a.add(e);\n}", [
    CHECK_PRIVATE_REDECLARATION,
  ]),
  new PublishedFunction(Shape.ClassPrivateFieldGetOfBrandedReceiver, "function(s, a) {\nreturn s.get(_assertClassBrand(s, a));\n}", [
    ASSERT_CLASS_BRAND,
  ]),
  new PublishedFunction(
    Shape.ClassPrivateFieldSetOfBrandedReceiver,
    "function(s, a, r) {\nreturn s.set(_assertClassBrand(s, a), r), r;\n}",
    [ASSERT_CLASS_BRAND],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldSetOfBrandedReceiver,
    "function(privateMap, receiver, value) {\nprivateMap.set(_assertClassBrand(privateMap, receiver), value);\nreturn value;\n}",
    [ASSERT_CLASS_BRAND],
  ),
  new PublishedFunction(Shape.PrivateGetterCallOfBrandedReceiver, "function(s, r, a) {\nreturn a(_assertClassBrand(s, r));\n}", [
    ASSERT_CLASS_BRAND,
  ]),
  new PublishedFunction(Shape.PrivateSetterCallOfBrandedReceiver, "function(s, r, a, t) {\nreturn r(_assertClassBrand(s, a), t), t;\n}", [
    ASSERT_CLASS_BRAND,
  ]),
  new PublishedFunction(
    Shape.PrivateSetterCallOfBrandedReceiver,
    "function(privateMap, setter, receiver, value) {\nsetter(_assertClassBrand(privateMap, receiver), value);\nreturn value;\n}",
    [ASSERT_CLASS_BRAND],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldGetByDescriptor,
    'function(receiver, privateMap) {\nvar descriptor = _classExtractFieldDescriptor(receiver, privateMap, "get");\nreturn _classApplyDescriptorGet(receiver, descriptor);\n}',
    PUBLISHED_FUNCTIONS_TABLE,
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldSetByDescriptor,
    'function(receiver, privateMap, value) {\nvar descriptor = _classExtractFieldDescriptor(receiver, privateMap, "set");\n_classApplyDescriptorSet(receiver, descriptor, value);\nreturn value;\n}',
    PUBLISHED_FUNCTIONS_TABLE_2,
  ),
  new PublishedFunction(
    Shape.ClassExtractFieldDescriptorAnswersEntry,
    'function(receiver, privateMap, action) {\nif (!privateMap.has(receiver)) {\nthrow new TypeError("attempted to " + action + " private field on non-instance");\n}\nreturn privateMap.get(receiver);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ClassApplyDescriptorGetAnswersValue,
    "function(receiver, descriptor) {\nif (descriptor.get) {\nreturn descriptor.get.call(receiver);\n}\nreturn descriptor.value;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.ClassApplyDescriptorSetStoresValue,
    'function(receiver, descriptor, value) {\nif (descriptor.set) {\ndescriptor.set.call(receiver, value);\n} else {\nif (!descriptor.writable) {\nthrow new TypeError("attempted to set read only private field");\n}\ndescriptor.value = value;\n}\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ClassPrivateMethodOfReceiver,
    'function(receiver, privateSet, fn) {\nif (!privateSet.has(receiver)) {\nthrow new TypeError("attempted to get private field on non-instance");\n}\nreturn fn;\n}',
    [],
  ),
  new PublishedFunction(
    Shape.PrivateWrapperOfAccessors,
    "(obj, member, setter, getter) => ({\nset _(value) {\n__privateSet(obj, member, value, setter);\n},\nget _() {\nreturn __privateGet(obj, member, getter);\n}\n})",
    PUBLISHED_FUNCTIONS_TABLE_3,
  ),
  new PublishedFunction(Shape.ThrowTypeErrorThrowsMessage, "(msg) => {\nthrow TypeError(msg);\n}", []),
  new PublishedFunction(Shape.PrivateAccessCheckThrows, '(obj, member, msg) => member.has(obj) || __typeError("Cannot " + msg)', [
    TYPE_ERROR,
  ]),
  new PublishedFunction(
    Shape.PrivateAccessCheckThrows,
    '(obj, member, msg) => {\nif (!member.has(obj)) throw TypeError("Cannot " + msg);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldInAsksState,
    "(member, obj) => Object(obj) !== obj ? __typeError('Cannot use the \"in\" operator on this value') : member.has(obj)",
    [TYPE_ERROR],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldInAsksState,
    "(member, obj) => {\nif (Object(obj) !== obj) throw TypeError('Cannot use the \"in\" operator on this value');\nreturn member.has(obj);\n}",
    [],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldGetOrGetterCall,
    '(obj, member, getter) => (__accessCheck(obj, member, "read from private field"), getter ? getter.call(obj) : member.get(obj))',
    [ACCESS_CHECK],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldGetOrGetterCall,
    '(obj, member, getter) => {\n__accessCheck(obj, member, "read from private field");\nreturn getter ? getter.call(obj) : member.get(obj);\n}',
    [ACCESS_CHECK],
  ),
  new PublishedFunction(
    Shape.PrivateElementAddAnswersCollection,
    '(obj, member, value) => member.has(obj) ? __typeError("Cannot add the same private member more than once") : member instanceof WeakSet ? member.add(obj) : member.set(obj, value)',
    [TYPE_ERROR],
  ),
  new PublishedFunction(
    Shape.PrivateElementAddAnswersNothing,
    '(obj, member, value) => {\nif (member.has(obj)) throw TypeError("Cannot add the same private member more than once");\nmember instanceof WeakSet ? member.add(obj) : member.set(obj, value);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldSetOrSetterCall,
    '(obj, member, value, setter) => (__accessCheck(obj, member, "write to private field"), setter ? setter.call(obj, value) : member.set(obj, value), value)',
    [ACCESS_CHECK],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldSetOrSetterCall,
    '(obj, member, value, setter) => {\n__accessCheck(obj, member, "write to private field");\nsetter ? setter.call(obj, value) : member.set(obj, value);\nreturn value;\n}',
    [ACCESS_CHECK],
  ),
  new PublishedFunction(
    Shape.ClassPrivateMethodOfReceiver,
    '(obj, member, method) => (__accessCheck(obj, member, "access private method"), method)',
    [ACCESS_CHECK],
  ),
  new PublishedFunction(
    Shape.ClassPrivateMethodOfReceiver,
    '(obj, member, method) => {\n__accessCheck(obj, member, "access private method");\nreturn method;\n}',
    [ACCESS_CHECK],
  ),
  new PublishedFunction(
    Shape.DefineNormalPropertyDefinesWhatIsThereAndStoresWhatIsNot,
    "(obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value",
    [DEFINE_PROPERTY],
  ),
  new PublishedFunction(
    Shape.PublicFieldAnswersValue,
    '(obj, key, value) => {\n__defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);\nreturn value;\n}',
    [DEFINE_NORMAL_PROPERTY],
  ),
  new PublishedFunction(
    Shape.PublicFieldAnswersWhatDefiningAnswers,
    '(obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value)',
    [DEFINE_NORMAL_PROPERTY],
  ),
  new PublishedFunction(
    Shape.PublicFieldReturnsObject,
    "function(obj, key, value) {\nif (key in obj) {\nObject.defineProperty(obj, key, { value: value, enumerable: true, configurable: true, writable: true });\n} else {\nobj[key] = value;\n}\nreturn obj;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.PublicFieldWithConvertedKey,
    "function(obj, key, value) {\nkey = _toPropertyKey(key);\nif (key in obj) {\nObject.defineProperty(obj, key, { value: value, enumerable: true, configurable: true, writable: true });\n} else {\nobj[key] = value;\n}\nreturn obj;\n}",
    [["_toPropertyKey", { kind: ReferenceKind.Helper, value: Helper.ToPropertyKey }]],
  ),
  new PublishedFunction(
    Shape.PublicFieldWithConvertedKey,
    "function(e, r, t) {\nreturn (r = _toPropertyKey(r)) in e ? Object.defineProperty(e, r, { value: t, enumerable: !0, configurable: !0, writable: !0 }) : e[r] = t, e;\n}",
    [["_toPropertyKey", { kind: ReferenceKind.Helper, value: Helper.ToPropertyKey }]],
  ),
  new PublishedFunction(
    Shape.PossibleConstructorReturnOrThis,
    'function(self, call) {\nif (!self) {\nthrow new ReferenceError("this hasn\'t been initialised - super() hasn\'t been called");\n}\nreturn call && (typeof call === "object" || typeof call === "function") ? call : self;\n}',
    [],
  ),
  new PublishedFunction(
    Shape.PossibleConstructorReturnOrThis,
    'function(self, call) {\nif (call && (typeof call === "object" || typeof call === "function")) {\nreturn call;\n}\nreturn _assertThisInitialized(self);\n}',
    [["_assertThisInitialized", { kind: ReferenceKind.Helper, value: Helper.AssertThisInitialized }]],
  ),
  new PublishedFunction(
    Shape.PossibleConstructorReturnChecked,
    'function(self, call) {\nif (call && (typeof call === "object" || typeof call === "function")) {\nreturn call;\n} else if (call !== void 0) {\nthrow new TypeError("Derived constructors may only return object or undefined");\n}\nreturn _assertThisInitialized(self);\n}',
    [["_assertThisInitialized", { kind: ReferenceKind.Helper, value: Helper.AssertThisInitialized }]],
  ),
  new PublishedFunction(
    Shape.PossibleConstructorReturnChecked,
    'function(t, e) {\nif (e && ("object" == typeof e || "function" == typeof e)) return e;\nif (void 0 !== e) throw new TypeError("Derived constructors may only return object or undefined");\nreturn _assertThisInitialized(t);\n}',
    [["_assertThisInitialized", { kind: ReferenceKind.Helper, value: Helper.AssertThisInitialized }]],
  ),
  new PublishedFunction(
    Shape.PossibleConstructorReturnOrThis,
    'function(self, call) {\nif (!self) {\nthrow new ReferenceError("this hasn\'t been initialised - super() hasn\'t been called");\n}\nreturn call && (_typeof(call) === "object" || typeof call === "function") ? call : self;\n}',
    [["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }]],
  ),
  new PublishedFunction(
    Shape.PossibleConstructorReturnOrThis,
    'function(self, call) {\nif (call && (_typeof(call) === "object" || typeof call === "function")) {\nreturn call;\n}\nreturn _assertThisInitialized(self);\n}',
    [
      ["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }],
      ["_assertThisInitialized", { kind: ReferenceKind.Helper, value: Helper.AssertThisInitialized }],
    ],
  ),
  new PublishedFunction(
    Shape.PossibleConstructorReturnChecked,
    'function(self, call) {\nif (call && (_typeof(call) === "object" || typeof call === "function")) {\nreturn call;\n} else if (call !== void 0) {\nthrow new TypeError("Derived constructors may only return object or undefined");\n}\nreturn _assertThisInitialized(self);\n}',
    [
      ["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }],
      ["_assertThisInitialized", { kind: ReferenceKind.Helper, value: Helper.AssertThisInitialized }],
    ],
  ),
  new PublishedFunction(
    Shape.PossibleConstructorReturnChecked,
    'function(t, e) {\nif (e && ("object" == _typeof(e) || "function" == typeof e)) return e;\nif (void 0 !== e) throw new TypeError("Derived constructors may only return object or undefined");\nreturn _assertThisInitialized(t);\n}',
    [
      ["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }],
      ["_assertThisInitialized", { kind: ReferenceKind.Helper, value: Helper.AssertThisInitialized }],
    ],
  ),
  new PublishedFunction(
    Shape.AssertThisInitializedReturnsThis,
    "function(self) {\nif (self === void 0) {\nthrow new ReferenceError(\"this hasn't been initialised - super() hasn't been called\");\n}\nreturn self;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.AssertThisInitializedReturnsThis,
    "function(e) {\nif (void 0 === e) throw new ReferenceError(\"this hasn't been initialised - super() hasn't been called\");\nreturn e;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.CallSuperConstructsParent,
    "function(t, o, e) {\nreturn o = _getPrototypeOf(o), _possibleConstructorReturn(t, _isNativeReflectConstruct() ? Reflect.construct(o, e || [], _getPrototypeOf(t).constructor) : o.apply(t, e));\n}",
    [
      ["_getPrototypeOf", { kind: ReferenceKind.Helper, value: Helper.GetPrototypeOf }],
      ["_possibleConstructorReturn", { kind: ReferenceKind.Helper, value: Helper.PossibleConstructorReturn }],
      ["_isNativeReflectConstruct", { kind: ReferenceKind.Helper, value: Helper.IsNativeReflectConstruct }],
    ],
  ),
  new PublishedFunction(
    Shape.CallSuperConstructsParent,
    "function(_this, derived, args) {\nderived = _getPrototypeOf(derived);\nreturn _possibleConstructorReturn(_this, _isNativeReflectConstruct() ? Reflect.construct(derived, args || [], _getPrototypeOf(_this).constructor) : derived.apply(_this, args));\n}",
    [
      ["_getPrototypeOf", { kind: ReferenceKind.Helper, value: Helper.GetPrototypeOf }],
      ["_possibleConstructorReturn", { kind: ReferenceKind.Helper, value: Helper.PossibleConstructorReturn }],
      ["_isNativeReflectConstruct", { kind: ReferenceKind.Helper, value: Helper.IsNativeReflectConstruct }],
    ],
  ),
  new PublishedFunction(
    Shape.CreateSuperConstructsParent,
    "function(Derived) {\nvar hasNativeReflectConstruct = _isNativeReflectConstruct();\nreturn function _createSuperInternal() {\nvar Super = _getPrototypeOf(Derived), result;\nif (hasNativeReflectConstruct) {\nvar NewTarget = _getPrototypeOf(this).constructor;\nresult = Reflect.construct(Super, arguments, NewTarget);\n} else {\nresult = Super.apply(this, arguments);\n}\nreturn _possibleConstructorReturn(this, result);\n};\n}",
    [
      ["_isNativeReflectConstruct", { kind: ReferenceKind.Helper, value: Helper.IsNativeReflectConstruct }],
      ["_getPrototypeOf", { kind: ReferenceKind.Helper, value: Helper.GetPrototypeOf }],
      ["_possibleConstructorReturn", { kind: ReferenceKind.Helper, value: Helper.PossibleConstructorReturn }],
    ],
  ),
  new PublishedFunction(
    Shape.ClassCallCheckByInstanceOf,
    'function(instance, Constructor) {\nif (!(instance instanceof Constructor)) {\nthrow new TypeError("Cannot call a class as a function");\n}\n}',
    [],
  ),
  new PublishedFunction(
    Shape.GetPrototypeOfReplacesItself,
    "function _getPrototypeOf(t) {\nreturn _getPrototypeOf = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function (t) {\nreturn t.__proto__ || Object.getPrototypeOf(t);\n}, _getPrototypeOf(t);\n}",
    [],
  ),
  new PublishedFunction(
    Shape.GetPrototypeOfReplacesItself,
    "function _getPrototypeOf(o) {\n_getPrototypeOf = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function _getPrototypeOf(o) {\nreturn o.__proto__ || Object.getPrototypeOf(o);\n};\nreturn _getPrototypeOf(o);\n}",
    [],
  ),
  new PublishedFunction(
    Shape.GetPrototypeOfReplacesItself,
    "function _getPrototypeOf(o) {\n_getPrototypeOf = Object.setPrototypeOf ? Object.getPrototypeOf : function _getPrototypeOf(o) {\nreturn o.__proto__ || Object.getPrototypeOf(o);\n};\nreturn _getPrototypeOf(o);\n}",
    [],
  ),
  new PublishedFunction(
    Shape.IsNativeReflectConstructByTrial,
    "function _isNativeReflectConstruct() {\ntry {\nvar t = !Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function () {}));\n} catch (t) {}\nreturn (_isNativeReflectConstruct = function () {\nreturn !!t;\n})();\n}",
    [],
  ),
  new PublishedFunction(
    Shape.IsNativeReflectConstructByTrial,
    "function _isNativeReflectConstruct() {\ntry {\nvar t = !Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function () {}));\n} catch (t) {}\nreturn (_isNativeReflectConstruct = function _isNativeReflectConstruct() {\nreturn !!t;\n})();\n}",
    [],
  ),
  new PublishedFunction(
    Shape.IsNativeReflectConstructByTrial,
    'function _isNativeReflectConstruct() {\nif (typeof Reflect === "undefined" || !Reflect.construct) return false;\nif (Reflect.construct.sham) return false;\nif (typeof Proxy === "function") return true;\ntry {\nBoolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function () {}));\nreturn true;\n} catch (e) {\nreturn false;\n}\n}',
    [],
  ),
  new PublishedFunction(
    Shape.DefinePropertiesOfDescriptors,
    'function(target, props) {\nfor (var i = 0; i < props.length; i++) {\nvar descriptor = props[i];\ndescriptor.enumerable = descriptor.enumerable || false;\ndescriptor.configurable = true;\nif ("value" in descriptor) descriptor.writable = true;\nObject.defineProperty(target, descriptor.key, descriptor);\n}\n}',
    [],
  ),
  new PublishedFunction(
    Shape.CreateClassDefinesBothSides,
    "function(Constructor, protoProps, staticProps) {\nif (protoProps) _defineProperties(Constructor.prototype, protoProps);\nif (staticProps) _defineProperties(Constructor, staticProps);\nreturn Constructor;\n}",
    [["_defineProperties", { kind: ReferenceKind.Helper, value: Helper.DefineProperties }]],
  ),
  new PublishedFunction(
    Shape.CreateClassDefinesBothSidesAndLocksPrototype,
    'function(Constructor, protoProps, staticProps) {\nif (protoProps) _defineProperties(Constructor.prototype, protoProps);\nif (staticProps) _defineProperties(Constructor, staticProps);\nObject.defineProperty(Constructor, "prototype", { writable: false });\nreturn Constructor;\n}',
    [["_defineProperties", { kind: ReferenceKind.Helper, value: Helper.DefineProperties }]],
  ),
  new PublishedFunction(
    Shape.DefinePropertiesOfDescriptorsUnderConvertedKeys,
    'function(target, props) {\nfor (var i = 0; i < props.length; i++) {\nvar descriptor = props[i];\ndescriptor.enumerable = descriptor.enumerable || false;\ndescriptor.configurable = true;\nif ("value" in descriptor) descriptor.writable = true;\nObject.defineProperty(target, _toPropertyKey(descriptor.key), descriptor);\n}\n}',
    [["_toPropertyKey", { kind: ReferenceKind.Helper, value: Helper.ToPropertyKey }]],
  ),
  new PublishedFunction(
    Shape.DefinePropertiesOfDescriptorsUnderConvertedKeys,
    'function(e, r) {\nfor (var t = 0; t < r.length; t++) {\nvar o = r[t];\no.enumerable = o.enumerable || !1, o.configurable = !0, "value" in o && (o.writable = !0), Object.defineProperty(e, _toPropertyKey(o.key), o);\n}\n}',
    [["_toPropertyKey", { kind: ReferenceKind.Helper, value: Helper.ToPropertyKey }]],
  ),
  new PublishedFunction(
    Shape.CreateClassDefinesBothSidesAndLocksPrototype,
    'function(e, r, t) {\nreturn r && _defineProperties(e.prototype, r), t && _defineProperties(e, t), Object.defineProperty(e, "prototype", { writable: !1 }), e;\n}',
    [["_defineProperties", { kind: ReferenceKind.Helper, value: Helper.DefineProperties }]],
  ),
  new PublishedFunction(
    Shape.CreateClassDefinesAndLocksPrototype,
    'function(e, r, t) {\nreturn r && _defineProperties(e.prototype, r), Object.defineProperty(e, "prototype", { writable: !1 }), e;\n}',
    [["_defineProperties", { kind: ReferenceKind.Helper, value: Helper.DefineProperties }]],
  ),
  new PublishedFunction(
    Shape.CreateClassDefinesAndLocksPrototype,
    'function(e, r) {\nreturn r && _defineProperties(e.prototype, r), Object.defineProperty(e, "prototype", { writable: !1 }), e;\n}',
    [["_defineProperties", { kind: ReferenceKind.Helper, value: Helper.DefineProperties }]],
  ),
  new PublishedFunction(
    Shape.CreateClassDefinesAndLocksPrototype,
    'function(Constructor, protoProps, staticProps) {\nif (protoProps) _defineProperties(Constructor.prototype, protoProps);\nObject.defineProperty(Constructor, "prototype", { writable: false });\nreturn Constructor;\n}',
    [["_defineProperties", { kind: ReferenceKind.Helper, value: Helper.DefineProperties }]],
  ),
  new PublishedFunction(
    Shape.CreateClassDefinesPrototype,
    "function(Constructor, protoProps, staticProps) {\nif (protoProps) _defineProperties(Constructor.prototype, protoProps);\nreturn Constructor;\n}",
    [["_defineProperties", { kind: ReferenceKind.Helper, value: Helper.DefineProperties }]],
  ),
  new PublishedFunction(
    Shape.CreateClassDefinesAndLocksPrototype,
    'function(Constructor, protoProps) {\nif (protoProps) _defineProperties(Constructor.prototype, protoProps);\nObject.defineProperty(Constructor, "prototype", { writable: false });\nreturn Constructor;\n}',
    [["_defineProperties", { kind: ReferenceKind.Helper, value: Helper.DefineProperties }]],
  ),
  new PublishedFunction(
    Shape.CreateClassDefinesPrototype,
    "function(Constructor, protoProps) {\nif (protoProps) _defineProperties(Constructor.prototype, protoProps);\nreturn Constructor;\n}",
    [["_defineProperties", { kind: ReferenceKind.Helper, value: Helper.DefineProperties }]],
  ),
  new PublishedFunction(
    Shape.ToPropertyKeyAnswersSymbolOrText,
    'function(arg) {\nvar key = _toPrimitive(arg, "string");\nreturn _typeof(key) === "symbol" ? key : String(key);\n}',
    [
      ["_toPrimitive", { kind: ReferenceKind.Helper, value: Helper.ToPrimitive }],
      ["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }],
    ],
  ),
  new PublishedFunction(
    Shape.ToPropertyKeyAnswersSymbolOrText,
    'function(t) {\nvar i = _toPrimitive(t, "string");\nreturn "symbol" == _typeof(i) ? i : String(i);\n}',
    [
      ["_toPrimitive", { kind: ReferenceKind.Helper, value: Helper.ToPrimitive }],
      ["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }],
    ],
  ),
  new PublishedFunction(
    Shape.ToPropertyKeyAnswersSymbolOrText,
    'function(t) {\nvar i = _toPrimitive(t, "string");\nreturn "symbol" == _typeof(i) ? i : i + "";\n}',
    [
      ["_toPrimitive", { kind: ReferenceKind.Helper, value: Helper.ToPrimitive }],
      ["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }],
    ],
  ),
  new PublishedFunction(
    Shape.ToPrimitiveAsksMethodOfObject,
    'function(input, hint) {\nif (_typeof(input) !== "object" || input === null) return input;\nvar prim = input[Symbol.toPrimitive];\nif (prim !== undefined) {\nvar res = prim.call(input, hint || "default");\nif (_typeof(res) !== "object") return res;\nthrow new TypeError("@@toPrimitive must return a primitive value.");\n}\nreturn (hint === "string" ? String : Number)(input);\n}',
    [["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }]],
  ),
  new PublishedFunction(
    Shape.ToPrimitiveAsksMethodOfObject,
    'function(t, r) {\nif ("object" != _typeof(t) || !t) return t;\nvar e = t[Symbol.toPrimitive];\nif (void 0 !== e) {\nvar i = e.call(t, r || "default");\nif ("object" != _typeof(i)) return i;\nthrow new TypeError("@@toPrimitive must return a primitive value.");\n}\nreturn ("string" === r ? String : Number)(t);\n}',
    [["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }]],
  ),
  new PublishedFunction(
    Shape.ToPropertyKeyAnswersSymbolOrText,
    'function(arg) {\nvar key = _toPrimitive(arg, "string");\nreturn typeof key === "symbol" ? key : String(key);\n}',
    [["_toPrimitive", { kind: ReferenceKind.Helper, value: Helper.ToPrimitive }]],
  ),
  new PublishedFunction(
    Shape.ToPropertyKeyAnswersSymbolOrText,
    'function(t) {\nvar i = _toPrimitive(t, "string");\nreturn "symbol" == typeof i ? i : i + "";\n}',
    [["_toPrimitive", { kind: ReferenceKind.Helper, value: Helper.ToPrimitive }]],
  ),
  new PublishedFunction(
    Shape.ToPrimitiveAsksMethodOfObject,
    'function(input, hint) {\nif (typeof input !== "object" || input === null) return input;\nvar prim = input[Symbol.toPrimitive];\nif (prim !== undefined) {\nvar res = prim.call(input, hint || "default");\nif (typeof res !== "object") return res;\nthrow new TypeError("@@toPrimitive must return a primitive value.");\n}\nreturn (hint === "string" ? String : Number)(input);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ToPrimitiveAsksMethodOfObject,
    'function(t, r) {\nif ("object" != typeof t || !t) return t;\nvar e = t[Symbol.toPrimitive];\nif (void 0 !== e) {\nvar i = e.call(t, r || "default");\nif ("object" != typeof i) return i;\nthrow new TypeError("@@toPrimitive must return a primitive value.");\n}\nreturn ("string" === r ? String : Number)(t);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ToPrimitiveAsksMethodOfObject,
    'function(t, r) {\nif ("object" != typeof t || !t) return t;\nvar e = t[Symbol.toPrimitive];\nif (void 0 !== e) {\nvar i = e.call(t, r);\nif ("object" != typeof i) return i;\nthrow new TypeError("@@toPrimitive must return a primitive value.");\n}\nreturn (String)(t);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ToPrimitiveAsksMethodOfObject,
    'function(t, r) {\nif ("object" != _typeof(t) || !t) return t;\nvar e = t[Symbol.toPrimitive];\nif (void 0 !== e) {\nvar i = e.call(t, r);\nif ("object" != _typeof(i)) return i;\nthrow new TypeError("@@toPrimitive must return a primitive value.");\n}\nreturn (String)(t);\n}',
    [["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }]],
  ),
  new PublishedFunction(
    Shape.ToPrimitiveAsksMethodOfObject,
    'function(t, r) {\nif ("object" != typeof t || !t) return t;\nvar e = t[Symbol.toPrimitive];\nif (void 0 !== e) {\nvar i = e.call(t, r || "default");\nif ("object" != typeof i) return i;\nthrow new TypeError("@@toPrimitive must return a primitive value.");\n}\nreturn (String)(t);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ToPrimitiveAsksMethodOfObject,
    'function(t, r) {\nif ("object" != _typeof(t) || !t) return t;\nvar e = t[Symbol.toPrimitive];\nif (void 0 !== e) {\nvar i = e.call(t, r || "default");\nif ("object" != _typeof(i)) return i;\nthrow new TypeError("@@toPrimitive must return a primitive value.");\n}\nreturn (String)(t);\n}',
    [["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }]],
  ),
  new PublishedFunction(
    Shape.ToPrimitiveAsksMethodOfObject,
    'function(t, e) {\nif ("object" != _typeof(t) || !t) return t;\nvar r;\nif ("undefined" != typeof Symbol && void 0 !== (r = t[Symbol.toPrimitive])) {\nvar i = r.call(t, e || "default");\nif ("object" != _typeof(i)) return i;\nthrow new TypeError("@@toPrimitive must return a primitive value.");\n}\nreturn ("string" === e ? String : Number)(t);\n}',
    [["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }]],
  ),
  new PublishedFunction(
    Shape.TypeofAnswersSymbolForSymbols,
    'function _typeof(o) {\n"@babel/helpers - typeof";\nreturn _typeof = "function" == typeof Symbol && "symbol" == typeof Symbol.iterator ? function (o) {\nreturn typeof o;\n} : function (o) {\nreturn o && "function" == typeof Symbol && o.constructor === Symbol && o !== Symbol.prototype ? "symbol" : typeof o;\n}, _typeof(o);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.TypeofAnswersSymbolForSymbols,
    'function _typeof(obj) {\nif (typeof Symbol === "function" && typeof Symbol.iterator === "symbol") {\n_typeof = function _typeof(obj) {\nreturn typeof obj;\n};\n} else {\n_typeof = function _typeof(obj) {\nreturn obj && typeof Symbol === "function" && obj.constructor === Symbol && obj !== Symbol.prototype ? "symbol" : typeof obj;\n};\n}\nreturn _typeof(obj);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.TypeofAnswersSymbolForSymbols,
    'function _typeof(obj) {\n"@babel/helpers - typeof";\nif (typeof Symbol === "function" && typeof Symbol.iterator === "symbol") {\n_typeof = function _typeof(obj) {\nreturn typeof obj;\n};\n} else {\n_typeof = function _typeof(obj) {\nreturn obj && typeof Symbol === "function" && obj.constructor === Symbol && obj !== Symbol.prototype ? "symbol" : typeof obj;\n};\n}\nreturn _typeof(obj);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.AssignReplacesItself,
    "function _extends() {\nreturn _extends = Object.assign ? Object.assign.bind() : function (n) {\nfor (var e = 1; e < arguments.length; e++) {\nvar t = arguments[e];\nfor (var r in t) ({}).hasOwnProperty.call(t, r) && (n[r] = t[r]);\n}\nreturn n;\n}, _extends.apply(null, arguments);\n}",
    [],
  ),
  new PublishedFunction(
    Shape.AssignReplacesItself,
    "function _extends() {\n_extends = Object.assign ? Object.assign.bind() : function (target) {\nfor (var i = 1; i < arguments.length; i++) {\nvar source = arguments[i];\nfor (var key in source) {\nif (Object.prototype.hasOwnProperty.call(source, key)) {\ntarget[key] = source[key];\n}\n}\n}\nreturn target;\n};\nreturn _extends.apply(this, arguments);\n}",
    [],
  ),
  new PublishedFunction(
    Shape.AssignReplacesItself,
    "function _extends() {\n_extends = Object.assign || function (target) {\nfor (var i = 1; i < arguments.length; i++) {\nvar source = arguments[i];\nfor (var key in source) {\nif (Object.prototype.hasOwnProperty.call(source, key)) {\ntarget[key] = source[key];\n}\n}\n}\nreturn target;\n};\nreturn _extends.apply(this, arguments);\n}",
    [],
  ),
  new PublishedFunction(
    Shape.ExportStarBindsNamesTheTargetLacks,
    'function(m, o) {\nfor (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(o, p)) __createBinding(o, m, p);\n}',
    [["__createBinding", { kind: ReferenceKind.Helper, value: Helper.CreateBinding }]],
  ),
  new PublishedFunction(
    Shape.ExportStarInLineDefinesGettersForNamesThatDiffer,
    'function (key) {\nif (key === "default" || key === "__esModule") return;\nif (key in exports && exports[key] === _x[key]) return;\nObject.defineProperty(exports, key, {\nenumerable: true,\nget: function () {\nreturn _x[key];\n}\n});\n}',
    [["_x", { kind: ReferenceKind.Holder }]],
  ),
  new PublishedFunction(
    Shape.ExportStarInlineIfDifferent,
    'function (key) {\nif (key === "default" || key === "__esModule") return;\nif (Object.prototype.hasOwnProperty.call(_exportNames, key)) return;\nif (key in exports && exports[key] === _x[key]) return;\nObject.defineProperty(exports, key, {\nenumerable: true,\nget: function () {\nreturn _x[key];\n}\n});\n}',
    [
      ["_exportNames", { kind: ReferenceKind.Holder }],
      ["_x", { kind: ReferenceKind.Holder }],
    ],
  ),
  new PublishedFunction(
    Shape.ExportStarInLineDefinesGettersForNamesThatDiffer,
    'function (key) {\nif (key === "default" || key === "__esModule") return;\nif (key in exports && exports[key] === _x[key]) return;\nObject.defineProperty(exports, key, {\nenumerable: true,\nget: function get() {\nreturn _x[key];\n}\n});\n}',
    [["_x", { kind: ReferenceKind.Holder }]],
  ),
  new PublishedFunction(
    Shape.ExportStarInlineIfDifferent,
    'function (key) {\nif (key === "default" || key === "__esModule") return;\nif (Object.prototype.hasOwnProperty.call(_exportNames, key)) return;\nif (key in exports && exports[key] === _x[key]) return;\nObject.defineProperty(exports, key, {\nenumerable: true,\nget: function get() {\nreturn _x[key];\n}\n});\n}',
    [
      ["_exportNames", { kind: ReferenceKind.Holder }],
      ["_x", { kind: ReferenceKind.Holder }],
    ],
  ),
  new PublishedFunction(
    Shape.ExportStarInline,
    'function (key) {\nif (key === "default" || key === "__esModule") return;\nObject.defineProperty(exports, key, {\nenumerable: true,\nget: function () {\nreturn _x[key];\n}\n});\n}',
    [["_x", { kind: ReferenceKind.Holder }]],
  ),
  new PublishedFunction(
    Shape.ExportStarInline,
    'function (key) {\nif (key === "default" || key === "__esModule") return;\nObject.defineProperty(exports, key, {\nenumerable: true,\nget: function get() {\nreturn _x[key];\n}\n});\n}',
    [["_x", { kind: ReferenceKind.Holder }]],
  ),
  new PublishedFunction(
    Shape.ExportStarInlineIfUnlisted,
    'function (key) {\nif (key === "default" || key === "__esModule") return;\nif (Object.prototype.hasOwnProperty.call(_exportNames, key)) return;\nObject.defineProperty(exports, key, {\nenumerable: true,\nget: function () {\nreturn _x[key];\n}\n});\n}',
    [
      ["_exportNames", { kind: ReferenceKind.Holder }],
      ["_x", { kind: ReferenceKind.Holder }],
    ],
  ),
  new PublishedFunction(
    Shape.ExportStarInlineIfUnlisted,
    'function (key) {\nif (key === "default" || key === "__esModule") return;\nif (Object.prototype.hasOwnProperty.call(_exportNames, key)) return;\nObject.defineProperty(exports, key, {\nenumerable: true,\nget: function get() {\nreturn _x[key];\n}\n});\n}',
    [
      ["_exportNames", { kind: ReferenceKind.Holder }],
      ["_x", { kind: ReferenceKind.Holder }],
    ],
  ),
  new PublishedFunction(
    Shape.ExportStarInlineIfMissing,
    "function (k) {\nif (k !== 'default' && !Object.prototype.hasOwnProperty.call(exports, k)) Object.defineProperty(exports, k, {\nenumerable: true,\nget: function () { return _x[k]; }\n});\n}",
    [["_x", { kind: ReferenceKind.Holder }]],
  ),
  new PublishedFunction(
    Shape.ExportStarOfKeysIfMissing,
    'function _export_star(from, to) {\nObject.keys(from).forEach(function(k) {\nif (k !== "default" && !Object.prototype.hasOwnProperty.call(to, k)) {\nObject.defineProperty(to, k, {\nenumerable: true,\nget: function() {\nreturn from[k];\n}\n});\n}\n});\nreturn from;\n}',
    [],
  ),
  new PublishedFunction(
    Shape.CreateBindingDefinesGetter,
    "function(o, m, k, k2) {\nif (k2 === undefined) k2 = k;\nObject.defineProperty(o, k2, { enumerable: true, get: function() { return m[k]; } });\n}",
    [],
  ),
  new PublishedFunction(
    Shape.CreateBindingReusesDescriptor,
    'function(o, m, k, k2) {\nif (k2 === undefined) k2 = k;\nvar desc = Object.getOwnPropertyDescriptor(m, k);\nif (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {\ndesc = { enumerable: true, get: function() { return m[k]; } };\n}\nObject.defineProperty(o, k2, desc);\n}',
    [],
  ),
  new PublishedFunction(Shape.CreateBindingCopiesValue, "function(o, m, k, k2) {\nif (k2 === undefined) k2 = k;\no[k2] = m[k];\n}", []),
  new PublishedFunction(
    Shape.ClassPrivateFieldGetFromWeakMap,
    'function (receiver, privateMap) {\nif (!privateMap.has(receiver)) {\nthrow new TypeError("attempted to get private field on non-instance");\n}\nreturn privateMap.get(receiver);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldGetByKind,
    'function (receiver, state, kind, f) {\nif (kind === "a" && !f) throw new TypeError("Private accessor was defined without a getter");\nif (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot read private member from an object whose class did not declare it");\nreturn kind === "m" ? f : kind === "a" ? f.call(receiver) : f ? f.value : state.get(receiver);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldSetInWeakMap,
    'function (receiver, privateMap, value) {\nif (!privateMap.has(receiver)) {\nthrow new TypeError("attempted to set private field on non-instance");\n}\nprivateMap.set(receiver, value);\nreturn value;\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldSetByKind,
    'function (receiver, state, value, kind, f) {\nif (kind === "m") throw new TypeError("Private method is not writable");\nif (kind === "a" && !f) throw new TypeError("Private accessor was defined without a setter");\nif (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot write private member to an object whose class did not declare it");\nreturn (kind === "a" ? f.call(receiver, value) : f ? f.value = value : state.set(receiver, value)), value;\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ClassPrivateFieldInAsksStateOrComparesConstructor,
    'function(state, receiver) {\nif (receiver === null || (typeof receiver !== "object" && typeof receiver !== "function")) throw new TypeError("Cannot use \'in\' operator on non-object");\nreturn typeof state === "function" ? receiver === state : state.has(receiver);\n}',
    [],
  ),
  new PublishedFunction(Shape.MarkAsModuleDefinesFlag, '(target) => __defProp(target, "__esModule", {value: true})', [DEFINE_PROPERTY]),
  new PublishedFunction(
    Shape.ExportDefinesGetters,
    "(target, all) => {\nfor (var name in all)\n__defProp(target, name, {get: all[name], enumerable: true});\n}",
    [DEFINE_PROPERTY],
  ),
  new PublishedFunction(
    Shape.ExportDefinesGetters,
    "function _export(target, all) {\nfor(var name in all)Object.defineProperty(target, name, {\nenumerable: true,\nget: all[name]\n});\n}",
    [],
  ),
  new PublishedFunction(
    Shape.ExportGettersOfLiteral,
    "function _export(target, all) {\nfor(var name in all)Object.defineProperty(target, name, {\nenumerable: true,\nget: Object.getOwnPropertyDescriptor(all, name).get\n});\n}",
    [],
  ),
  new PublishedFunction(
    Shape.ExportGettersIfMissing,
    "(exports, definition) => {\nfor (var key in definition) {\nif (__webpack_require__.o(definition, key) && !__webpack_require__.o(exports, key)) {\nObject.defineProperty(exports, key, { enumerable: true, get: definition[key] });\n}\n}\n}",
    [["__webpack_require__", { kind: ReferenceKind.Holder }]],
  ),
  new PublishedFunction(
    Shape.ExportGettersIfMissing,
    "(e, t) => {\nfor (var r in t) n.o(t, r) && !n.o(e, r) && Object.defineProperty(e, r, { enumerable: !0, get: t[r] });\n}",
    [["n", { kind: ReferenceKind.Holder }]],
  ),
  new PublishedFunction(
    Shape.MarkAsModuleWithTag,
    '(exports) => {\nif (typeof Symbol !== "undefined" && Symbol.toStringTag) {\nObject.defineProperty(exports, Symbol.toStringTag, { value: "Module" });\n}\nObject.defineProperty(exports, "__esModule", { value: true });\n}',
    [],
  ),
  new PublishedFunction(
    Shape.MarkAsModuleWithTag,
    '(e) => {\n"undefined" != typeof Symbol && Symbol.toStringTag && Object.defineProperty(e, Symbol.toStringTag, { value: "Module" }), Object.defineProperty(e, "__esModule", { value: !0 });\n}',
    [],
  ),
  new PublishedFunction(Shape.HasOwnByObjectPrototype, "(obj, prop) => Object.prototype.hasOwnProperty.call(obj, prop)", []),
  new PublishedFunction(
    Shape.ExportMarksModuleAndDefinesGetters,
    "(target, all) => {\n__markAsModule(target);\nfor (var name in all)\n__defProp(target, name, { get: all[name], enumerable: true });\n}",
    [["__markAsModule", { kind: ReferenceKind.Helper, value: Helper.MarkAsModule }], DEFINE_PROPERTY],
  ),
  new PublishedFunction(
    Shape.ExportDefinesGettersAndSettersOfTheLastName,
    "(target, all) => {\nfor (var name in all)\n__defProp(target, name, {\nget: all[name],\nenumerable: true,\nconfigurable: true,\nset: (newValue) => (all[name] = () => newValue),\n});\n}",
    [DEFINE_PROPERTY],
  ),
  new PublishedFunction(
    Shape.ExportDefinesGettersAndBoundSetters,
    "(target, all) => {\nfor (var name in all)\n__defProp(target, name, {\nget: all[name],\nenumerable: true,\nconfigurable: true,\nset: __exportSetter.bind(all, name),\n});\n}",
    [DEFINE_PROPERTY, ["__exportSetter", { kind: ReferenceKind.Helper, value: Helper.ExportSetter }]],
  ),
  new PublishedFunction(
    Shape.ExportSetterStoresBoundReturnValue,
    "function __exportSetter(name, newValue) {\nthis[name] = __returnValue.bind(null, newValue);\n}",
    [["__returnValue", { kind: ReferenceKind.Helper, value: Helper.ReturnValue }]],
  ),
  new PublishedFunction(Shape.ReturnValueReturnsArgument, "v => v", []),
  new PublishedFunction(
    Shape.CommonJsRunsCallbackOnce,
    "(callback, module2) => () => {\nif (!module2) {\nmodule2 = {exports: {}};\ncallback(module2.exports, module2);\n}\nreturn module2.exports;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsCallbackOnce,
    "(callback, module2) => () => (module2 || (module2 = {exports: {}}, callback(module2.exports, module2)), module2.exports)",
    [],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsCallbackOnce,
    "(cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports)",
    [],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsCallbackOnceThenDropsIt,
    "(cb, mod) => () => (\nmod || (cb((mod = { exports: {} }).exports, mod), cb = null), mod.exports\n)",
    [],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsFirstKeyOnce,
    "(cb, mod) => function __require() {\nreturn mod || (0, cb[Object.keys(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsFirstKeyOnce,
    "(cb, mod) => function() {\nreturn mod || (0, cb[Object.keys(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsFirstOwnNameOnce,
    "(cb, mod) => function __require() {\nreturn mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;\n}",
    [GET_OWN_PROPERTY_NAMES],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsFirstOwnNameOnce,
    "(cb, mod) => function() {\nreturn mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;\n}",
    [GET_OWN_PROPERTY_NAMES],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsFirstOwnNameOnceThenDropsIt,
    "(cb, mod) =>\nfunction () {\nreturn (\nmod || ((0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), cb = null), mod.exports\n);\n}",
    [GET_OWN_PROPERTY_NAMES],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsFirstOwnNameAgainAfterThrow,
    "(cb, mod) => function __require() {\ntry {\nreturn mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;\n} catch (e) {\nthrow mod = 0, e;\n}\n}",
    [GET_OWN_PROPERTY_NAMES],
  ),
  new PublishedFunction(
    Shape.CommonJsRunsFirstOwnNameAgainAfterThrow,
    "(cb, mod) => function() {\ntry {\nreturn mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;\n} catch (e) {\nthrow mod = 0, e;\n}\n}",
    [GET_OWN_PROPERTY_NAMES],
  ),
  new PublishedFunction(Shape.EsmRunsFunctionOnce, "(fn, res) => () => (fn && (res = fn((fn = 0))), res)", []),
  new PublishedFunction(
    Shape.EsmRunsFunctionOnceRethrows,
    "(fn, res, err) => () => {\nif (fn)\ntry {\nres = fn((fn = 0));\n} catch (e) {\nerr = [e];\n}\nif (err) throw err[0];\nreturn res;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.EsmRunsFunctionOnceRethrows,
    "(fn, res, err) => () => {\nif (err) throw err[0];\ntry {\nreturn (fn && (res = fn((fn = 0))), res);\n} catch (e) {\nthrow ((err = [e]), e);\n}\n}",
    [],
  ),
  new PublishedFunction(
    Shape.EsmRunsFirstKeyOnce,
    "(fn, res) => function __init() {\nreturn fn && (res = (0, fn[Object.keys(fn)[0]])(fn = 0)), res;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.EsmRunsFirstKeyOnce,
    "(fn, res) => function() {\nreturn fn && (res = (0, fn[Object.keys(fn)[0]])(fn = 0)), res;\n}",
    [],
  ),
  new PublishedFunction(
    Shape.EsmRunsFirstOwnNameOnce,
    "(fn, res) => function __init() {\nreturn fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;\n}",
    [GET_OWN_PROPERTY_NAMES],
  ),
  new PublishedFunction(
    Shape.EsmRunsFirstOwnNameOnce,
    "(fn, res) => function() {\nreturn fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;\n}",
    [GET_OWN_PROPERTY_NAMES],
  ),
  new PublishedFunction(
    Shape.EsmRunsFirstOwnNameOnceRethrows,
    "(fn, res, err) => function __init() {\nif (err) throw err[0];\ntry {\nreturn fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;\n} catch (e) {\nthrow err = [e], e;\n}\n}",
    [GET_OWN_PROPERTY_NAMES],
  ),
  new PublishedFunction(
    Shape.EsmRunsFirstOwnNameOnceRethrows,
    "(fn, res, err) => function() {\nif (err) throw err[0];\ntry {\nreturn fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;\n} catch (e) {\nthrow err = [e], e;\n}\n}",
    [GET_OWN_PROPERTY_NAMES],
  ),
  new PublishedFunction(
    Shape.RequireFactoryPrefersRequire,
    '(x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {\nget: (a, b) => (typeof require !== "undefined" ? require : a)[b]\n}) : x',
    [],
  ),
  new PublishedFunction(
    Shape.RequireFactoryPrefersRequire,
    '(x) => typeof require < "u" ? require : typeof Proxy < "u" ? new Proxy(x, {\nget: (a, b) => (typeof require < "u" ? require : a)[b]\n}) : x',
    [],
  ),
  new PublishedFunction(
    Shape.CopyPropertiesDefinesGettersForOwnNamesTheTargetLacks,
    '(to, from, except, desc) => {\nif (from && typeof from === "object" || typeof from === "function") {\nfor (let key of __getOwnPropNames(from))\nif (!__hasOwnProp.call(to, key) && key !== except)\n__defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });\n}\nreturn to;\n}',
    PUBLISHED_FUNCTIONS_TABLE_4,
  ),
  new PublishedFunction(
    Shape.CopyPropertiesDefinesGettersForOwnNamesTheTargetLacks,
    '(to, from, except, desc) => {\nif (from && typeof from == "object" || typeof from == "function")\nfor (let key of __getOwnPropNames(from))\n!__hasOwnProp.call(to, key) && key !== except && __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });\nreturn to;\n}',
    PUBLISHED_FUNCTIONS_TABLE_4,
  ),
  new PublishedFunction(
    Shape.CopyPropertiesDefinesGettersForOwnNamesTheTargetLacks,
    '(to, from, except, desc) => {\nif (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {\nkey = keys[i];\nif (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {\nget: ((k) => from[k]).bind(null, key),\nenumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable\n});\n}\nreturn to;\n}',
    PUBLISHED_FUNCTIONS_TABLE_4,
  ),
  new PublishedFunction(
    Shape.ToCommonJsCopiesOntoNewMarkedObject,
    '(mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod)',
    PUBLISHED_FUNCTIONS_TABLE_5,
  ),
  new PublishedFunction(
    Shape.ToEsModuleShowsUnmarkedValueAsDefault,
    '(mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(\nisNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,\nmod\n))',
    PUBLISHED_FUNCTIONS_TABLE_6,
  ),
  new PublishedFunction(
    Shape.ToEsModuleShowsValueWithoutDefaultAsDefault,
    '(mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {\nvalue: mod,\nenumerable: true\n}) : target, mod))',
    PUBLISHED_FUNCTIONS_TABLE_7,
  ),
  new PublishedFunction(
    Shape.ReExportCopiesAllButDefault,
    '(target, mod, secondTarget) => (__copyProps(target, mod, "default"), secondTarget && __copyProps(secondTarget, mod, "default"))',
    [COPY_PROPERTIES],
  ),
  new PublishedFunction(
    Shape.SetModuleDefaultDefinesValue,
    'function(o, v) {\nObject.defineProperty(o, "default", { enumerable: true, value: v });\n}',
    [],
  ),
  new PublishedFunction(Shape.SetModuleDefaultStoresValue, 'function(o, v) {\no["default"] = v;\n}', []),
  new PublishedFunction(
    Shape.ImportStarAnswersMarkedValueOrBindsItsEnumerableNames,
    'function (mod) {\nif (mod && mod.__esModule) return mod;\nvar result = {};\nif (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);\n__setModuleDefault(result, mod);\nreturn result;\n}',
    [
      ["__createBinding", { kind: ReferenceKind.Helper, value: Helper.CreateBinding }],
      ["__setModuleDefault", { kind: ReferenceKind.Helper, value: Helper.SetModuleDefault }],
    ],
  ),
  new PublishedFunction(
    Shape.ImportStarAnswersMarkedValueOrBindsItsOwnNames,
    'function () {\nvar ownKeys = function(o) {\nownKeys = Object.getOwnPropertyNames || function (o) {\nvar ar = [];\nfor (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;\nreturn ar;\n};\nreturn ownKeys(o);\n};\nreturn function (mod) {\nif (mod && mod.__esModule) return mod;\nvar result = {};\nif (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);\n__setModuleDefault(result, mod);\nreturn result;\n};\n}',
    [
      ["__createBinding", { kind: ReferenceKind.Helper, value: Helper.CreateBinding }],
      ["__setModuleDefault", { kind: ReferenceKind.Helper, value: Helper.SetModuleDefault }],
    ],
  ),
  new PublishedFunction(
    Shape.WildcardCacheReturnsMap,
    'function _getRequireWildcardCache() {\nif (typeof WeakMap !== "function") return null;\nvar cache = new WeakMap();\n_getRequireWildcardCache = function () {\nreturn cache;\n};\nreturn cache;\n}',
    [],
  ),
  new PublishedFunction(
    Shape.WildcardCacheReturnsMap,
    'function _getRequireWildcardCache(nodeInterop) {\nif (typeof WeakMap !== "function") return null;\nvar cacheBabelInterop = new WeakMap();\nvar cacheNodeInterop = new WeakMap();\nreturn (_getRequireWildcardCache = function (nodeInterop) {\nreturn nodeInterop ? cacheNodeInterop : cacheBabelInterop;\n})(nodeInterop);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.WildcardCacheReturnsMap,
    'function _getRequireWildcardCache(e) {\nif ("function" != typeof WeakMap) return null;\nvar r = new WeakMap(), t = new WeakMap();\nreturn (_getRequireWildcardCache = function (e) {\nreturn e ? t : r;\n})(e);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ImportStarMarkedOrCopied,
    "function _interopRequireWildcard(obj) {\nif (obj && obj.__esModule) {\nreturn obj;\n} else {\nvar newObj = {};\nif (obj != null) {\nfor (var key in obj) {\nif (Object.prototype.hasOwnProperty.call(obj, key)) newObj[key] = obj[key];\n}\n}\nnewObj.default = obj;\nreturn newObj;\n}\n}",
    [],
  ),
  new PublishedFunction(
    Shape.ImportStarMarkedOrCopied,
    "function _interopRequireWildcard(obj) {\nif (obj && obj.__esModule) {\nreturn obj;\n} else {\nvar newObj = {};\nif (obj != null) {\nfor (var key in obj) {\nif (Object.prototype.hasOwnProperty.call(obj, key)) {\nvar desc = Object.defineProperty && Object.getOwnPropertyDescriptor ? Object.getOwnPropertyDescriptor(obj, key) : {};\nif (desc.get || desc.set) {\nObject.defineProperty(newObj, key, desc);\n} else {\nnewObj[key] = obj[key];\n}\n}\n}\n}\nnewObj.default = obj;\nreturn newObj;\n}\n}",
    [],
  ),
  new PublishedFunction(
    Shape.ImportStarMarkedOrCopied,
    'function _interopRequireWildcard(obj) {\nif (obj && obj.__esModule) {\nreturn obj;\n}\nif (obj === null || typeof obj !== "object" && typeof obj !== "function") {\nreturn { default: obj };\n}\nvar cache = _getRequireWildcardCache();\nif (cache && cache.has(obj)) {\nreturn cache.get(obj);\n}\nvar newObj = {};\nvar hasPropertyDescriptor = Object.defineProperty && Object.getOwnPropertyDescriptor;\nfor (var key in obj) {\nif (Object.prototype.hasOwnProperty.call(obj, key)) {\nvar desc = hasPropertyDescriptor ? Object.getOwnPropertyDescriptor(obj, key) : null;\nif (desc && (desc.get || desc.set)) {\nObject.defineProperty(newObj, key, desc);\n} else {\nnewObj[key] = obj[key];\n}\n}\n}\nnewObj.default = obj;\nif (cache) {\ncache.set(obj, newObj);\n}\nreturn newObj;\n}',
    [WILDCARD_CACHE],
  ),
  new PublishedFunction(
    Shape.ImportStarMarkedOrCopied,
    'function _interopRequireWildcard(obj, nodeInterop) {\nif (!nodeInterop && obj && obj.__esModule) {\nreturn obj;\n}\nif (obj === null || typeof obj !== "object" && typeof obj !== "function") {\nreturn { default: obj };\n}\nvar cache = _getRequireWildcardCache(nodeInterop);\nif (cache && cache.has(obj)) {\nreturn cache.get(obj);\n}\nvar newObj = {};\nvar hasPropertyDescriptor = Object.defineProperty && Object.getOwnPropertyDescriptor;\nfor (var key in obj) {\nif (key !== "default" && Object.prototype.hasOwnProperty.call(obj, key)) {\nvar desc = hasPropertyDescriptor ? Object.getOwnPropertyDescriptor(obj, key) : null;\nif (desc && (desc.get || desc.set)) {\nObject.defineProperty(newObj, key, desc);\n} else {\nnewObj[key] = obj[key];\n}\n}\n}\nnewObj.default = obj;\nif (cache) {\ncache.set(obj, newObj);\n}\nreturn newObj;\n}',
    [WILDCARD_CACHE],
  ),
  new PublishedFunction(
    Shape.ImportStarMarkedOrCopied,
    'function _interopRequireWildcard(obj, nodeInterop) {\nif (!nodeInterop && obj && obj.__esModule) {\nreturn obj;\n}\nif (obj === null || typeof obj !== "object" && typeof obj !== "function") {\nreturn { default: obj };\n}\nvar cache = _getRequireWildcardCache(nodeInterop);\nif (cache && cache.has(obj)) {\nreturn cache.get(obj);\n}\nvar newObj = { __proto__: null };\nvar hasPropertyDescriptor = Object.defineProperty && Object.getOwnPropertyDescriptor;\nfor (var key in obj) {\nif (key !== "default" && Object.prototype.hasOwnProperty.call(obj, key)) {\nvar desc = hasPropertyDescriptor ? Object.getOwnPropertyDescriptor(obj, key) : null;\nif (desc && (desc.get || desc.set)) {\nObject.defineProperty(newObj, key, desc);\n} else {\nnewObj[key] = obj[key];\n}\n}\n}\nnewObj.default = obj;\nif (cache) {\ncache.set(obj, newObj);\n}\nreturn newObj;\n}',
    [WILDCARD_CACHE],
  ),
  new PublishedFunction(
    Shape.ImportStarMarkedOrCopied,
    'function _interopRequireWildcard(e, r) {\nif (!r && e && e.__esModule) return e;\nif (null === e || "object" != typeof e && "function" != typeof e) return { default: e };\nvar t = _getRequireWildcardCache(r);\nif (t && t.has(e)) return t.get(e);\nvar n = { __proto__: null }, a = Object.defineProperty && Object.getOwnPropertyDescriptor;\nfor (var u in e) if ("default" !== u && {}.hasOwnProperty.call(e, u)) {\nvar i = a ? Object.getOwnPropertyDescriptor(e, u) : null;\ni && (i.get || i.set) ? Object.defineProperty(n, u, i) : n[u] = e[u];\n}\nreturn n.default = e, t && t.set(e, n), n;\n}',
    [WILDCARD_CACHE],
  ),
  new PublishedFunction(
    Shape.ImportStarMarkedOrCopied,
    "function _interopNamespace(e) {\nif (e && e.__esModule) return e;\nvar n = Object.create(null);\nif (e) {\nObject.keys(e).forEach(function (k) {\nif (k !== 'default') {\nvar d = Object.getOwnPropertyDescriptor(e, k);\nObject.defineProperty(n, k, d.get ? d : {\nenumerable: true,\nget: function () { return e[k]; }\n});\n}\n});\n}\nn[\"default\"] = e;\nreturn Object.freeze(n);\n}",
    [],
  ),
  new PublishedFunction(
    Shape.WildcardCacheReturnsMap,
    'function _getRequireWildcardCache(nodeInterop) {\nif (typeof WeakMap !== "function") return null;\nvar cacheBabelInterop = new WeakMap();\nvar cacheNodeInterop = new WeakMap();\nreturn (_getRequireWildcardCache = function _getRequireWildcardCache(nodeInterop) {\nreturn nodeInterop ? cacheNodeInterop : cacheBabelInterop;\n})(nodeInterop);\n}',
    [],
  ),
  new PublishedFunction(
    Shape.ImportStarMarkedOrCopied,
    'function _interopRequireWildcard(obj, nodeInterop) {\nif (!nodeInterop && obj && obj.__esModule) {\nreturn obj;\n}\nif (obj === null || _typeof(obj) !== "object" && typeof obj !== "function") {\nreturn { "default": obj };\n}\nvar cache = _getRequireWildcardCache(nodeInterop);\nif (cache && cache.has(obj)) {\nreturn cache.get(obj);\n}\nvar newObj = {};\nvar hasPropertyDescriptor = Object.defineProperty && Object.getOwnPropertyDescriptor;\nfor (var key in obj) {\nif (key !== "default" && Object.prototype.hasOwnProperty.call(obj, key)) {\nvar desc = hasPropertyDescriptor ? Object.getOwnPropertyDescriptor(obj, key) : null;\nif (desc && (desc.get || desc.set)) {\nObject.defineProperty(newObj, key, desc);\n} else {\nnewObj[key] = obj[key];\n}\n}\n}\nnewObj["default"] = obj;\nif (cache) {\ncache.set(obj, newObj);\n}\nreturn newObj;\n}',
    [["_typeof", { kind: ReferenceKind.Helper, value: Helper.Typeof }], WILDCARD_CACHE],
  ),
  new PublishedFunction(
    Shape.ImportDefaultAnswersMarkedValueOrWrapsIt,
    'function (mod) {\nreturn (mod && mod.__esModule) ? mod : { "default": mod };\n}',
    [],
  ),
];
