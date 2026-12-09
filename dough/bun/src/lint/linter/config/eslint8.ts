"use on demand";
"use among threads";
import { orderOfTextAndBytes } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { searchBy } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { parse } from "../../json.ts";
import { formattingRule } from "../registry.ts";
import { Message, type Meta, Plugin } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";

/** The rule is in `eslint:all`. */
export const ALL: u8 = 2;

/** `meta.hasSuggestions` */
const SUGGESTS: u8 = 8;

/** `meta.fixable` */
const FIXABLE: u8 = 4;

/** The rule is in `eslint:recommended`. */
export const RECOMMENDED: u8 = 1;

/** All rules except [the layout rules that are deprecated today](formatting_rule), sorted by name. */
export const RULES: Lasting<[string, u8][]> = [
  ["accessor-pairs", ALL],
  ["array-callback-return", ALL | SUGGESTS],
  ["arrow-body-style", ALL | FIXABLE],
  ["block-scoped-var", ALL],
  ["callback-return", 0],
  ["camelcase", ALL],
  ["capitalized-comments", ALL | FIXABLE],
  ["class-methods-use-this", ALL],
  ["complexity", ALL],
  ["consistent-return", ALL],
  ["consistent-this", ALL],
  ["constructor-super", RECOMMENDED | ALL],
  ["curly", ALL | FIXABLE],
  ["default-case", ALL],
  ["default-case-last", ALL],
  ["default-param-last", ALL],
  ["dot-notation", ALL | FIXABLE],
  ["eqeqeq", ALL | FIXABLE],
  ["for-direction", RECOMMENDED | ALL],
  ["func-name-matching", ALL],
  ["func-names", ALL],
  ["func-style", ALL],
  ["getter-return", RECOMMENDED | ALL],
  ["global-require", 0],
  ["grouped-accessor-pairs", ALL],
  ["guard-for-in", ALL],
  ["handle-callback-err", 0],
  ["id-blacklist", 0],
  ["id-denylist", ALL],
  ["id-length", ALL],
  ["id-match", ALL],
  ["init-declarations", ALL],
  ["logical-assignment-operators", ALL | FIXABLE | SUGGESTS],
  ["max-classes-per-file", ALL],
  ["max-depth", ALL],
  ["max-lines", ALL],
  ["max-lines-per-function", ALL],
  ["max-nested-callbacks", ALL],
  ["max-params", ALL],
  ["max-statements", ALL],
  ["new-cap", ALL],
  ["no-alert", ALL],
  ["no-array-constructor", ALL | SUGGESTS],
  ["no-async-promise-executor", RECOMMENDED | ALL],
  ["no-await-in-loop", ALL],
  ["no-bitwise", ALL],
  ["no-buffer-constructor", 0],
  ["no-caller", ALL],
  ["no-case-declarations", RECOMMENDED | ALL],
  ["no-catch-shadow", 0],
  ["no-class-assign", RECOMMENDED | ALL],
  ["no-compare-neg-zero", RECOMMENDED | ALL],
  ["no-cond-assign", RECOMMENDED | ALL],
  ["no-console", ALL | SUGGESTS],
  ["no-const-assign", RECOMMENDED | ALL],
  ["no-constant-binary-expression", ALL],
  ["no-constant-condition", RECOMMENDED | ALL],
  ["no-constructor-return", ALL],
  ["no-continue", ALL],
  ["no-control-regex", RECOMMENDED | ALL],
  ["no-debugger", RECOMMENDED | ALL],
  ["no-delete-var", RECOMMENDED | ALL],
  ["no-div-regex", ALL | FIXABLE],
  ["no-dupe-args", RECOMMENDED | ALL],
  ["no-dupe-class-members", RECOMMENDED | ALL],
  ["no-dupe-else-if", RECOMMENDED | ALL],
  ["no-dupe-keys", RECOMMENDED | ALL],
  ["no-duplicate-case", RECOMMENDED | ALL],
  ["no-duplicate-imports", ALL],
  ["no-else-return", ALL | FIXABLE],
  ["no-empty", RECOMMENDED | ALL | SUGGESTS],
  ["no-empty-character-class", RECOMMENDED | ALL],
  ["no-empty-function", ALL],
  ["no-empty-pattern", RECOMMENDED | ALL],
  ["no-empty-static-block", ALL],
  ["no-eq-null", ALL],
  ["no-eval", ALL],
  ["no-ex-assign", RECOMMENDED | ALL],
  ["no-extend-native", ALL],
  ["no-extra-bind", ALL | FIXABLE],
  ["no-extra-boolean-cast", RECOMMENDED | ALL | FIXABLE],
  ["no-extra-label", ALL | FIXABLE],
  ["no-fallthrough", RECOMMENDED | ALL],
  ["no-func-assign", RECOMMENDED | ALL],
  ["no-global-assign", RECOMMENDED | ALL],
  ["no-implicit-coercion", ALL | FIXABLE],
  ["no-implicit-globals", ALL],
  ["no-implied-eval", ALL],
  ["no-import-assign", RECOMMENDED | ALL],
  ["no-inline-comments", ALL],
  ["no-inner-declarations", RECOMMENDED | ALL],
  ["no-invalid-regexp", RECOMMENDED | ALL],
  ["no-invalid-this", ALL],
  ["no-irregular-whitespace", RECOMMENDED | ALL],
  ["no-iterator", ALL],
  ["no-label-var", ALL],
  ["no-labels", ALL],
  ["no-lone-blocks", ALL],
  ["no-lonely-if", ALL | FIXABLE],
  ["no-loop-func", ALL],
  ["no-loss-of-precision", RECOMMENDED | ALL],
  ["no-magic-numbers", ALL],
  ["no-misleading-character-class", RECOMMENDED | ALL | SUGGESTS],
  ["no-mixed-requires", 0],
  ["no-multi-assign", ALL],
  ["no-multi-str", ALL],
  ["no-native-reassign", 0],
  ["no-negated-condition", ALL],
  ["no-negated-in-lhs", 0],
  ["no-nested-ternary", ALL],
  ["no-new", ALL],
  ["no-new-func", ALL],
  ["no-new-native-nonconstructor", ALL],
  ["no-new-object", 0],
  ["no-new-require", 0],
  ["no-new-symbol", RECOMMENDED | ALL],
  ["no-new-wrappers", ALL],
  ["no-nonoctal-decimal-escape", RECOMMENDED | ALL | SUGGESTS],
  ["no-obj-calls", RECOMMENDED | ALL],
  ["no-object-constructor", ALL | SUGGESTS],
  ["no-octal", RECOMMENDED | ALL],
  ["no-octal-escape", ALL],
  ["no-param-reassign", ALL],
  ["no-path-concat", 0],
  ["no-plusplus", ALL],
  ["no-process-env", 0],
  ["no-process-exit", 0],
  ["no-promise-executor-return", ALL | SUGGESTS],
  ["no-proto", ALL],
  ["no-prototype-builtins", RECOMMENDED | ALL | SUGGESTS],
  ["no-redeclare", RECOMMENDED | ALL],
  ["no-regex-spaces", RECOMMENDED | ALL | FIXABLE],
  ["no-restricted-exports", ALL],
  ["no-restricted-globals", ALL],
  ["no-restricted-imports", ALL],
  ["no-restricted-modules", 0],
  ["no-restricted-properties", ALL],
  ["no-restricted-syntax", ALL],
  ["no-return-assign", ALL],
  ["no-return-await", SUGGESTS],
  ["no-script-url", ALL],
  ["no-self-assign", RECOMMENDED | ALL],
  ["no-self-compare", ALL],
  ["no-sequences", ALL],
  ["no-setter-return", RECOMMENDED | ALL],
  ["no-shadow", ALL],
  ["no-shadow-restricted-names", RECOMMENDED | ALL],
  ["no-sparse-arrays", RECOMMENDED | ALL],
  ["no-sync", 0],
  ["no-template-curly-in-string", ALL],
  ["no-ternary", ALL],
  ["no-this-before-super", RECOMMENDED | ALL],
  ["no-throw-literal", ALL],
  ["no-undef", RECOMMENDED | ALL],
  ["no-undef-init", ALL | FIXABLE],
  ["no-undefined", ALL],
  ["no-underscore-dangle", ALL],
  ["no-unexpected-multiline", RECOMMENDED | ALL],
  ["no-unmodified-loop-condition", ALL],
  ["no-unneeded-ternary", ALL | FIXABLE],
  ["no-unreachable", RECOMMENDED | ALL],
  ["no-unreachable-loop", ALL],
  ["no-unsafe-finally", RECOMMENDED | ALL],
  ["no-unsafe-negation", RECOMMENDED | ALL | SUGGESTS],
  ["no-unsafe-optional-chaining", RECOMMENDED | ALL],
  ["no-unused-expressions", ALL],
  ["no-unused-labels", RECOMMENDED | ALL | FIXABLE],
  ["no-unused-private-class-members", ALL],
  ["no-unused-vars", RECOMMENDED | ALL],
  ["no-use-before-define", ALL],
  ["no-useless-backreference", RECOMMENDED | ALL],
  ["no-useless-call", ALL],
  ["no-useless-catch", RECOMMENDED | ALL],
  ["no-useless-computed-key", ALL | FIXABLE],
  ["no-useless-concat", ALL],
  ["no-useless-constructor", ALL],
  ["no-useless-escape", RECOMMENDED | ALL | SUGGESTS],
  ["no-useless-rename", ALL | FIXABLE],
  ["no-useless-return", ALL | FIXABLE],
  ["no-var", ALL | FIXABLE],
  ["no-void", ALL],
  ["no-warning-comments", ALL],
  ["no-with", RECOMMENDED | ALL],
  ["object-shorthand", ALL | FIXABLE],
  ["one-var", ALL | FIXABLE],
  ["operator-assignment", ALL | FIXABLE],
  ["prefer-arrow-callback", ALL | FIXABLE],
  ["prefer-const", ALL | FIXABLE],
  ["prefer-destructuring", ALL | FIXABLE],
  ["prefer-exponentiation-operator", ALL | FIXABLE],
  ["prefer-named-capture-group", ALL | SUGGESTS],
  ["prefer-numeric-literals", ALL | FIXABLE],
  ["prefer-object-has-own", ALL | FIXABLE],
  ["prefer-object-spread", ALL | FIXABLE],
  ["prefer-promise-reject-errors", ALL],
  ["prefer-reflect", 0],
  ["prefer-regex-literals", ALL | SUGGESTS],
  ["prefer-rest-params", ALL],
  ["prefer-spread", ALL],
  ["prefer-template", ALL | FIXABLE],
  ["radix", ALL | SUGGESTS],
  ["require-atomic-updates", ALL],
  ["require-await", ALL],
  ["require-jsdoc", 0],
  ["require-unicode-regexp", ALL | SUGGESTS],
  ["require-yield", RECOMMENDED | ALL],
  ["sort-imports", ALL | FIXABLE],
  ["sort-keys", ALL],
  ["sort-vars", ALL | FIXABLE],
  ["strict", ALL | FIXABLE],
  ["symbol-description", ALL],
  ["unicode-bom", ALL | FIXABLE],
  ["use-isnan", RECOMMENDED | ALL],
  ["valid-jsdoc", FIXABLE],
  ["valid-typeof", RECOMMENDED | ALL | SUGGESTS],
  ["vars-on-top", ALL],
  ["yoda", ALL | FIXABLE],
];

const ESLINT8_RULES_AT_HAND: Inline<Lasting<[string, u8][]>, 217> = RULES.slice();

/** `meta.schema` as JSON, where it differs from `schema::data`. Sorted by rule name. */
const SCHEMAS: Lasting<[string, string][]> = [
  [
    "accessor-pairs",
    '[{"type":"object","properties":{"getWithoutSet":{"type":"boolean","default":false},"setWithoutGet":{"type":"boolean","default":true},"enforceForClassMembers":{"type":"boolean","default":true}},"additionalProperties":false}]',
  ],
  [
    "array-callback-return",
    '[{"type":"object","properties":{"allowImplicit":{"type":"boolean","default":false},"checkForEach":{"type":"boolean","default":false},"allowVoid":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "camelcase",
    '[{"type":"object","properties":{"ignoreDestructuring":{"type":"boolean","default":false},"ignoreImports":{"type":"boolean","default":false},"ignoreGlobals":{"type":"boolean","default":false},"properties":{"enum":["always","never"]},"allow":{"type":"array","items":[{"type":"string"}],"minItems":0,"uniqueItems":true}},"additionalProperties":false}]',
  ],
  [
    "class-methods-use-this",
    '[{"type":"object","properties":{"exceptMethods":{"type":"array","items":{"type":"string"}},"enforceForClassFields":{"type":"boolean","default":true}},"additionalProperties":false}]',
  ],
  [
    "complexity",
    '[{"oneOf":[{"type":"integer","minimum":0},{"type":"object","properties":{"maximum":{"type":"integer","minimum":0},"max":{"type":"integer","minimum":0}},"additionalProperties":false}]}]',
  ],
  [
    "consistent-return",
    '[{"type":"object","properties":{"treatUndefinedAsUnspecified":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "dot-notation",
    '[{"type":"object","properties":{"allowKeywords":{"type":"boolean","default":true},"allowPattern":{"type":"string","default":""}},"additionalProperties":false}]',
  ],
  [
    "func-names",
    '{"definitions":{"value":{"enum":["always","as-needed","never"]}},"items":[{"$ref":"#/definitions/value"},{"type":"object","properties":{"generators":{"$ref":"#/definitions/value"}},"additionalProperties":false}]}',
  ],
  [
    "func-style",
    '[{"enum":["declaration","expression"]},{"type":"object","properties":{"allowArrowFunctions":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["getter-return", '[{"type":"object","properties":{"allowImplicit":{"type":"boolean","default":false}},"additionalProperties":false}]'],
  ["grouped-accessor-pairs", '[{"enum":["anyOrder","getBeforeSet","setBeforeGet"]}]'],
  [
    "id-length",
    '[{"type":"object","properties":{"min":{"type":"integer","default":2},"max":{"type":"integer"},"exceptions":{"type":"array","uniqueItems":true,"items":{"type":"string"}},"exceptionPatterns":{"type":"array","uniqueItems":true,"items":{"type":"string"}},"properties":{"enum":["always","never"]}},"additionalProperties":false}]',
  ],
  [
    "id-match",
    '[{"type":"string"},{"type":"object","properties":{"properties":{"type":"boolean","default":false},"classFields":{"type":"boolean","default":false},"onlyDeclarations":{"type":"boolean","default":false},"ignoreDestructuring":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "max-nested-callbacks",
    '[{"oneOf":[{"type":"integer","minimum":0},{"type":"object","properties":{"maximum":{"type":"integer","minimum":0},"max":{"type":"integer","minimum":0}},"additionalProperties":false}]}]',
  ],
  [
    "max-params",
    '[{"oneOf":[{"type":"integer","minimum":0},{"type":"object","properties":{"maximum":{"type":"integer","minimum":0},"max":{"type":"integer","minimum":0}},"additionalProperties":false}]}]',
  ],
  [
    "new-cap",
    '[{"type":"object","properties":{"newIsCap":{"type":"boolean","default":true},"capIsNew":{"type":"boolean","default":true},"newIsCapExceptions":{"type":"array","items":{"type":"string"}},"newIsCapExceptionPattern":{"type":"string"},"capIsNewExceptions":{"type":"array","items":{"type":"string"}},"capIsNewExceptionPattern":{"type":"string"},"properties":{"type":"boolean","default":true}},"additionalProperties":false}]',
  ],
  [
    "no-bitwise",
    '[{"type":"object","properties":{"allow":{"type":"array","items":{"enum":["^","|","&","<<",">>",">>>","^=","|=","&=","<<=",">>=",">>>=","~"]},"uniqueItems":true},"int32Hint":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["no-constant-binary-expression", "[]"],
  [
    "no-constant-condition",
    '[{"type":"object","properties":{"checkLoops":{"type":"boolean","default":true}},"additionalProperties":false}]',
  ],
  ["no-constructor-return", "{}"],
  [
    "no-duplicate-imports",
    '[{"type":"object","properties":{"includeExports":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["no-else-return", '[{"type":"object","properties":{"allowElseIf":{"type":"boolean","default":true}},"additionalProperties":false}]'],
  ["no-empty", '[{"type":"object","properties":{"allowEmptyCatch":{"type":"boolean","default":false}},"additionalProperties":false}]'],
  [
    "no-empty-function",
    '[{"type":"object","properties":{"allow":{"type":"array","items":{"enum":["functions","arrowFunctions","generatorFunctions","methods","generatorMethods","getters","setters","constructors","asyncFunctions","asyncMethods"]},"uniqueItems":true}},"additionalProperties":false}]',
  ],
  [
    "no-empty-pattern",
    '[{"type":"object","properties":{"allowObjectPatternsAsParameters":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["no-eval", '[{"type":"object","properties":{"allowIndirect":{"type":"boolean","default":false}},"additionalProperties":false}]'],
  [
    "no-extra-boolean-cast",
    '[{"type":"object","properties":{"enforceForLogicalOperands":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "no-fallthrough",
    '[{"type":"object","properties":{"commentPattern":{"type":"string","default":""},"allowEmptyCase":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "no-implicit-coercion",
    '[{"type":"object","properties":{"boolean":{"type":"boolean","default":true},"number":{"type":"boolean","default":true},"string":{"type":"boolean","default":true},"disallowTemplateShorthand":{"type":"boolean","default":false},"allow":{"type":"array","items":{"enum":["~","!!","+","*"]},"uniqueItems":true}},"additionalProperties":false}]',
  ],
  [
    "no-implicit-globals",
    '[{"type":"object","properties":{"lexicalBindings":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["no-inner-declarations", '[{"enum":["functions","both"]}]'],
  [
    "no-invalid-regexp",
    '[{"type":"object","properties":{"allowConstructorFlags":{"type":"array","items":{"type":"string"}}},"additionalProperties":false}]',
  ],
  [
    "no-invalid-this",
    '[{"type":"object","properties":{"capIsConstructor":{"type":"boolean","default":true}},"additionalProperties":false}]',
  ],
  [
    "no-irregular-whitespace",
    '[{"type":"object","properties":{"skipComments":{"type":"boolean","default":false},"skipStrings":{"type":"boolean","default":true},"skipTemplates":{"type":"boolean","default":false},"skipRegExps":{"type":"boolean","default":false},"skipJSXText":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "no-labels",
    '[{"type":"object","properties":{"allowLoop":{"type":"boolean","default":false},"allowSwitch":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "no-magic-numbers",
    '[{"type":"object","properties":{"detectObjects":{"type":"boolean","default":false},"enforceConst":{"type":"boolean","default":false},"ignore":{"type":"array","items":{"anyOf":[{"type":"number"},{"type":"string","pattern":"^[+-]?(?:0|[1-9][0-9]*)n$"}]},"uniqueItems":true},"ignoreArrayIndexes":{"type":"boolean","default":false},"ignoreDefaultValues":{"type":"boolean","default":false},"ignoreClassFieldInitialValues":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["no-misleading-character-class", "[]"],
  [
    "no-multi-assign",
    '[{"type":"object","properties":{"ignoreNonDeclaration":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "no-plusplus",
    '[{"type":"object","properties":{"allowForLoopAfterthoughts":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "no-promise-executor-return",
    '[{"type":"object","properties":{"allowVoid":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["no-redeclare", '[{"type":"object","properties":{"builtinGlobals":{"type":"boolean","default":true}},"additionalProperties":false}]'],
  [
    "no-restricted-exports",
    '[{"anyOf":[{"type":"object","properties":{"restrictedNamedExports":{"type":"array","items":{"type":"string"},"uniqueItems":true}},"additionalProperties":false},{"type":"object","properties":{"restrictedNamedExports":{"type":"array","items":{"type":"string","pattern":"^(?!default$)"},"uniqueItems":true},"restrictDefaultExports":{"type":"object","properties":{"direct":{"type":"boolean"},"named":{"type":"boolean"},"defaultFrom":{"type":"boolean"},"namedFrom":{"type":"boolean"},"namespaceFrom":{"type":"boolean"}},"additionalProperties":false}},"additionalProperties":false}]}]',
  ],
  [
    "no-restricted-globals",
    '{"type":"array","items":{"oneOf":[{"type":"string"},{"type":"object","properties":{"name":{"type":"string"},"message":{"type":"string"}},"required":["name"],"additionalProperties":false}]},"uniqueItems":true,"minItems":0}',
  ],
  [
    "no-restricted-imports",
    '{"anyOf":[{"type":"array","items":{"anyOf":[{"type":"string"},{"type":"object","properties":{"name":{"type":"string"},"message":{"type":"string","minLength":1},"importNames":{"type":"array","items":{"type":"string"}}},"additionalProperties":false,"required":["name"]}]},"uniqueItems":true},{"type":"array","items":[{"type":"object","properties":{"paths":{"type":"array","items":{"anyOf":[{"type":"string"},{"type":"object","properties":{"name":{"type":"string"},"message":{"type":"string","minLength":1},"importNames":{"type":"array","items":{"type":"string"}}},"additionalProperties":false,"required":["name"]}]},"uniqueItems":true},"patterns":{"anyOf":[{"type":"array","items":{"type":"string"},"uniqueItems":true},{"type":"array","items":{"type":"object","properties":{"importNames":{"type":"array","items":{"type":"string"},"minItems":1,"uniqueItems":true},"group":{"type":"array","items":{"type":"string"},"minItems":1,"uniqueItems":true},"importNamePattern":{"type":"string"},"message":{"type":"string","minLength":1},"caseSensitive":{"type":"boolean"}},"additionalProperties":false,"required":["group"]},"uniqueItems":true}]}},"additionalProperties":false}],"additionalItems":false}]}',
  ],
  [
    "no-restricted-properties",
    '{"type":"array","items":{"anyOf":[{"type":"object","properties":{"object":{"type":"string"},"property":{"type":"string"},"message":{"type":"string"}},"additionalProperties":false,"required":["object"]},{"type":"object","properties":{"object":{"type":"string"},"property":{"type":"string"},"message":{"type":"string"}},"additionalProperties":false,"required":["property"]}]},"uniqueItems":true}',
  ],
  ["no-self-assign", '[{"type":"object","properties":{"props":{"type":"boolean","default":true}},"additionalProperties":false}]'],
  ["no-sequences", '[{"properties":{"allowInParentheses":{"type":"boolean","default":true}},"additionalProperties":false}]'],
  [
    "no-shadow",
    '[{"type":"object","properties":{"builtinGlobals":{"type":"boolean","default":false},"hoist":{"enum":["all","functions","never"],"default":"functions"},"allow":{"type":"array","items":{"type":"string"}},"ignoreOnInitialization":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["no-shadow-restricted-names", "[]"],
  ["no-undef", '[{"type":"object","properties":{"typeof":{"type":"boolean","default":false}},"additionalProperties":false}]'],
  [
    "no-underscore-dangle",
    '[{"type":"object","properties":{"allow":{"type":"array","items":{"type":"string"}},"allowAfterThis":{"type":"boolean","default":false},"allowAfterSuper":{"type":"boolean","default":false},"allowAfterThisConstructor":{"type":"boolean","default":false},"enforceInMethodNames":{"type":"boolean","default":false},"allowFunctionParams":{"type":"boolean","default":true},"enforceInClassFields":{"type":"boolean","default":false},"allowInArrayDestructuring":{"type":"boolean","default":true},"allowInObjectDestructuring":{"type":"boolean","default":true}},"additionalProperties":false}]',
  ],
  ["no-unmodified-loop-condition", "[]"],
  [
    "no-unneeded-ternary",
    '[{"type":"object","properties":{"defaultAssignment":{"type":"boolean","default":true}},"additionalProperties":false}]',
  ],
  [
    "no-unsafe-negation",
    '[{"type":"object","properties":{"enforceForOrderingRelations":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "no-unsafe-optional-chaining",
    '[{"type":"object","properties":{"disallowArithmeticOperators":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "no-unused-expressions",
    '[{"type":"object","properties":{"allowShortCircuit":{"type":"boolean","default":false},"allowTernary":{"type":"boolean","default":false},"allowTaggedTemplates":{"type":"boolean","default":false},"enforceForJSX":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "no-unused-vars",
    '[{"oneOf":[{"enum":["all","local"]},{"type":"object","properties":{"vars":{"enum":["all","local"]},"varsIgnorePattern":{"type":"string"},"args":{"enum":["all","after-used","none"]},"ignoreRestSiblings":{"type":"boolean"},"argsIgnorePattern":{"type":"string"},"caughtErrors":{"enum":["all","none"]},"caughtErrorsIgnorePattern":{"type":"string"},"destructuredArrayIgnorePattern":{"type":"string"}},"additionalProperties":false}]}]',
  ],
  [
    "no-use-before-define",
    '[{"oneOf":[{"enum":["nofunc"]},{"type":"object","properties":{"functions":{"type":"boolean"},"classes":{"type":"boolean"},"variables":{"type":"boolean"},"allowNamedExports":{"type":"boolean"}},"additionalProperties":false}]}]',
  ],
  [
    "no-useless-computed-key",
    '[{"type":"object","properties":{"enforceForClassMembers":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["no-useless-escape", "[]"],
  [
    "no-useless-rename",
    '[{"type":"object","properties":{"ignoreDestructuring":{"type":"boolean","default":false},"ignoreImport":{"type":"boolean","default":false},"ignoreExport":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["no-void", '[{"type":"object","properties":{"allowAsStatement":{"type":"boolean","default":false}},"additionalProperties":false}]'],
  [
    "one-var",
    '[{"oneOf":[{"enum":["always","never","consecutive"]},{"type":"object","properties":{"separateRequires":{"type":"boolean"},"var":{"enum":["always","never","consecutive"]},"let":{"enum":["always","never","consecutive"]},"const":{"enum":["always","never","consecutive"]}},"additionalProperties":false},{"type":"object","properties":{"initialized":{"enum":["always","never","consecutive"]},"uninitialized":{"enum":["always","never","consecutive"]}},"additionalProperties":false}]}]',
  ],
  [
    "prefer-arrow-callback",
    '[{"type":"object","properties":{"allowNamedFunctions":{"type":"boolean","default":false},"allowUnboundThis":{"type":"boolean","default":true}},"additionalProperties":false}]',
  ],
  [
    "prefer-const",
    '[{"type":"object","properties":{"destructuring":{"enum":["any","all"],"default":"any"},"ignoreReadBeforeAssign":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "prefer-promise-reject-errors",
    '[{"type":"object","properties":{"allowEmptyReject":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "prefer-regex-literals",
    '[{"type":"object","properties":{"disallowRedundantWrapping":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "require-atomic-updates",
    '[{"type":"object","properties":{"allowProperties":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "require-jsdoc",
    '[{"type":"object","properties":{"require":{"type":"object","properties":{"ClassDeclaration":{"type":"boolean","default":false},"MethodDefinition":{"type":"boolean","default":false},"FunctionDeclaration":{"type":"boolean","default":true},"ArrowFunctionExpression":{"type":"boolean","default":false},"FunctionExpression":{"type":"boolean","default":false}},"additionalProperties":false,"default":{}}},"additionalProperties":false}]',
  ],
  ["require-unicode-regexp", "[]"],
  [
    "sort-imports",
    '[{"type":"object","properties":{"ignoreCase":{"type":"boolean","default":false},"memberSyntaxSortOrder":{"type":"array","items":{"enum":["none","all","multiple","single"]},"uniqueItems":true,"minItems":4,"maxItems":4},"ignoreDeclarationSort":{"type":"boolean","default":false},"ignoreMemberSort":{"type":"boolean","default":false},"allowSeparatedGroups":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "sort-keys",
    '[{"enum":["asc","desc"]},{"type":"object","properties":{"caseSensitive":{"type":"boolean","default":true},"natural":{"type":"boolean","default":false},"minKeys":{"type":"integer","minimum":2,"default":2},"allowLineSeparatedGroups":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  ["sort-vars", '[{"type":"object","properties":{"ignoreCase":{"type":"boolean","default":false}},"additionalProperties":false}]'],
  [
    "use-isnan",
    '[{"type":"object","properties":{"enforceForSwitchCase":{"type":"boolean","default":true},"enforceForIndexOf":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "valid-jsdoc",
    '[{"type":"object","properties":{"prefer":{"type":"object","additionalProperties":{"type":"string"}},"preferType":{"type":"object","additionalProperties":{"type":"string"}},"requireReturn":{"type":"boolean","default":true},"requireParamDescription":{"type":"boolean","default":true},"requireReturnDescription":{"type":"boolean","default":true},"matchDescription":{"type":"string"},"requireReturnType":{"type":"boolean","default":true},"requireParamType":{"type":"boolean","default":true}},"additionalProperties":false}]',
  ],
  [
    "valid-typeof",
    '[{"type":"object","properties":{"requireStringLiterals":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
  [
    "yoda",
    '[{"enum":["always","never"]},{"type":"object","properties":{"exceptRange":{"type":"boolean","default":false},"onlyEquality":{"type":"boolean","default":false}},"additionalProperties":false}]',
  ],
];

const ESLINT8_SCHEMAS_AT_HAND: Inline<Lasting<[string, string][]>, 77> = SCHEMAS.slice();

/** The rule, a message's id in today's rule, and that message in ESLint 8. */
const MESSAGES: [[string, string, Message], [string, string, Message], [string, string, Message]] = [
  ["id-length", "tooLongPrivate", Message.new("tooLongPrivate", "Identifier name #'{{name}}' is too long (> {{max}}).")],
  ["no-eval", "unexpected", Message.new("unexpected", "eval can be harmful.")],
  ["no-implicit-coercion", "implicitCoercion", Message.new("useRecommendation", "use `{{recommendation}}` instead.")],
];

const MESSAGE_OF_TABLE: Lasting<[string, string, Message][]> = [MESSAGES[0], MESSAGES[1], MESSAGES[2]];

/** The built-in environments, sorted by name. */
const ENVIRONMENTS: Lasting<string[]> = [
  "amd",
  "applescript",
  "atomtest",
  "browser",
  "builtin",
  "commonjs",
  "embertest",
  "es2015",
  "es2016",
  "es2017",
  "es2018",
  "es2019",
  "es2020",
  "es2021",
  "es2022",
  "es2023",
  "es2024",
  "es6",
  "greasemonkey",
  "jasmine",
  "jest",
  "jquery",
  "meteor",
  "mocha",
  "mongo",
  "nashorn",
  "node",
  "phantomjs",
  "prototypejs",
  "protractor",
  "qunit",
  "serviceworker",
  "shared-node-browser",
  "shelljs",
  "webextensions",
  "worker",
];

function eslint8FlagsOf(name: Bytes): u8 | null {
  const at = searchBy(RULES, it => orderOfTextAndBytes(it[0], name));
  const result = at instanceof ThrownUsize ? null : at;
  if (result === null) return null;
  if (result >= 217) return null;
  return ESLINT8_RULES_AT_HAND[result][1];
}

/** True if there's a rule named `name`. */
export function hasRule(name: Bytes): boolean {
  "use inline";
  return eslint8FlagsOf(name) !== null || formattingRule(name) !== null;
}

/** True if there's an environment named `name`. */
export function hasEnvironment(name: Bytes): boolean {
  "use inline";
  return !(searchBy(ENVIRONMENTS, it => orderOfTextAndBytes(it, name)) instanceof ThrownUsize);
}

/** The `meta.schema` of the rule named `name`, if it differs from today's. */
export function schemaOf(name: Bytes): Json | null {
  const at = searchBy(SCHEMAS, it => orderOfTextAndBytes(it[0], name));
  const result = at instanceof ThrownUsize ? null : at;
  if (result === null) return null;
  if (result >= 77) return null;
  return parse(bytesNear(ESLINT8_SCHEMAS_AT_HAND[result][1]));
}

/** ESLint 8's version of the rule `meta`'s `message`. */
export function messageOf(meta: Pinned<Meta>, message: Message): Message {
  let left = MESSAGE_OF_TABLE;
  let found: [string, string, Message] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const it = left2[0];
    if (meta.plugin !== Plugin.Eslint) continue;
    if (it[0] === meta.name && it[1] === message.id) {
      found = it;
      break;
    }
  }
  return found !== null ? found[2] : message;
}

/** Returns whether the rule `meta` has fixes, and whether it has suggestions. */
export function changesOf(meta: Pinned<Meta>): [boolean, boolean] {
  "use inline";
  const flags = meta.plugin === Plugin.Eslint ? eslint8FlagsOf(bytesNear(meta.name)) : null;
  return flags !== null ? [(flags & FIXABLE) !== 0, (flags & SUGGESTS) !== 0] : [true, true];
}
