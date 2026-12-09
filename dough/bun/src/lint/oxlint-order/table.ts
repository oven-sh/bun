"use on demand";
"use among threads";
import { Plugin, When } from "../rule.ts";

/**
 * The node kinds that at least one oxlint rule is called with, under oxc's names (`AstType`), sorted and separated
 * by spaces.
 */
export const KINDS: string =
  "AccessorProperty ArrayAssignmentTarget ArrayExpression ArrayPattern ArrowFunctionExpression AssignmentExpression AssignmentPattern AssignmentTargetPropertyIdentifier AssignmentTargetPropertyProperty AwaitExpression BigIntLiteral BinaryExpression BindingIdentifier BindingProperty BindingRestElement BlockStatement BreakStatement CallExpression CatchParameter ChainExpression Class ClassBody ComputedMemberExpression ConditionalExpression ContinueStatement DebuggerStatement Directive DoWhileStatement ExportAllDeclaration ExportDeclaration ExportDefaultDeclaration ExportFromDeclaration ExportNamedDeclaration ExportSpecifier ExpressionStatement ForInStatement ForOfStatement ForStatement FormalParameter Function FunctionBody IdentifierName IdentifierReference IfStatement ImportDeclaration ImportDefaultSpecifier ImportExpression ImportMeta ImportSpecifier JSXAttribute JSXElement JSXFragment JSXOpeningElement JSXSpreadAttribute JSXText LabelIdentifier LabeledStatement LogicalExpression MethodDefinition NewExpression NullLiteral NumericLiteral ObjectAssignmentTarget ObjectExpression ObjectPattern ObjectProperty PrivateFieldExpression PrivateIdentifier Program PropertyDefinition RegExpLiteral ReturnStatement SequenceExpression SpreadElement StaticBlock StaticMemberExpression StringLiteral SwitchCase SwitchStatement TSAnyKeyword TSArrayType TSAsExpression TSBigIntKeyword TSBooleanKeyword TSClassImplements TSEnumBody TSEnumDeclaration TSEnumMember TSExportAssignment TSFunctionType TSImportEqualsDeclaration TSImportType TSInterfaceBody TSInterfaceDeclaration TSInterfaceHeritage TSMappedType TSMethodSignature TSModuleBlock TSNamespaceDeclaration TSNeverKeyword TSNonNullExpression TSNullKeyword TSNumberKeyword TSObjectKeyword TSPropertySignature TSStringKeyword TSSymbolKeyword TSTupleType TSTypeAliasDeclaration TSTypeAnnotation TSTypeAssertion TSTypeLiteral TSTypeParameterDeclaration TSTypeReference TSUndefinedKeyword TSUnknownKeyword TSVoidKeyword TaggedTemplateExpression TemplateLiteral ThisExpression ThrowStatement TryStatement UnaryExpression UpdateExpression VariableDeclaration VariableDeclarator WhileStatement WithStatement YieldExpression";

/**
 * The plugins in oxlint's order. Each plugin's rules are grouped by when they report: `runOnce` (`Once`),
 * `run` (`Entering`), `run_on_jest_node` (`AtTheEnd`) or tsgolint (`Last`). The names are separated by
 * spaces. Before each group of `run` rules are the node kinds they're called with (`NODE_TYPES`), as
 * comma-separated indices into `KINDS`.
 */
export const RULES: Lasting<[Plugin, When, string][]> = [
  [
    Plugin.Import,
    When.Once,
    "default export exports-last first group-exports max-dependencies named namespace no-cycle no-default-export no-duplicates no-named-as-default no-named-as-default-member no-namespace no-self-import prefer-default-export unambiguous 17 extensions",
  ],
  [
    Plugin.Import,
    When.Entering,
    "17 no-amd 17,22,66,75 no-commonjs 17,28,31,44,46 no-relative-parent-imports 17,28,31,44,46,90 no-nodejs-modules 17,44 no-absolute-path no-webpack-loader-syntax 17,44,90 newline-after-import 17,46 no-dynamic-require 28,29,31,32 no-named-export 29,30,32 no-mutable-exports 30 no-anonymous-default-export 34,44 no-unassigned-import 44 consistent-type-specifier-style no-empty-named-blocks no-named-default",
  ],
  [
    Plugin.Eslint,
    When.Once,
    "capitalized-comments max-classes-per-file max-lines max-statements no-dupe-class-members no-duplicate-imports no-extend-native no-global-assign no-implicit-globals no-inline-comments no-redeclare no-restricted-globals no-shadow no-shadow-restricted-names no-this-before-super no-undef no-unreachable no-unused-labels no-unused-private-class-members no-unused-vars no-useless-assignment no-warning-comments one-var prefer-rest-params sort-imports unicode-bom 46,90 no-restricted-imports 54,70,76,118 no-irregular-whitespace",
  ],
  [
    Plugin.Eslint,
    When.Entering,
    "0,58,69 class-methods-use-this 2 no-sparse-arrays 3,64 no-empty-pattern 4 arrow-body-style 4,39 array-callback-return default-param-last func-style getter-return max-lines-per-function max-nested-callbacks 4,39,69,74 complexity 4,39,89 max-params 4,40 require-await 5 no-return-assign no-self-assign operator-assignment 5,11,118,122 no-implicit-coercion 5,11,122 no-bitwise 5,23,27,37,43,126 no-cond-assign 5,43,57 logical-assignment-operators 5,65,69,125 func-name-matching 5,69,125 no-multi-assign 5,125 prefer-destructuring 9,36,124 no-await-in-loop 10,61 no-magic-numbers 11 eqeqeq no-compare-neg-zero no-eq-null no-self-compare no-unsafe-negation no-useless-concat prefer-template yoda 11,17,22,117 no-unexpected-multiline 11,17,77,78 use-isnan 11,57 no-constant-binary-expression 12,39,58,65,66,69,75 no-underscore-dangle 12,41,42,55,67 id-denylist id-match 12,41,67 id-length 12,42 no-undefined 13,58,65,69 no-useless-computed-key 15 no-lone-blocks 15,78 no-empty 16,24 no-extra-label 16,24,56 no-labels 16,24,71,120 no-unsafe-finally 17 no-alert no-extra-bind no-implied-eval no-prototype-builtins no-useless-call prefer-exponentiation-operator prefer-numeric-literals prefer-object-has-own prefer-object-spread prefer-spread radix symbol-description 17,19,122 no-extra-boolean-cast 17,21,63,92,111 accessor-pairs 17,59 new-cap no-array-constructor no-invalid-regexp no-new-func no-obj-calls no-object-constructor prefer-promise-reject-errors prefer-regex-literals 17,59,70 no-control-regex no-misleading-character-class no-regex-spaces no-useless-backreference prefer-named-capture-group require-unicode-regexp 17,68,119 no-eval 18 no-ex-assign 19 no-unsafe-optional-chaining 20 constructor-super no-class-assign 21,63,92,111 grouped-accessor-pairs 22,62,64,75 no-restricted-properties 22,66,75 no-iterator no-proto 22,75 no-console 23 no-nested-ternary no-ternary no-unneeded-ternary 23,27,37,43,126 no-constant-condition 23,43 no-negated-condition 24 no-continue 25 no-debugger 27,35,36,37,43,78,121,126,127 max-depth 27,35,36,37,43,126 curly 27,35,36,37,126 no-loop-func no-unreachable-loop 27,37,126 no-unmodified-loop-condition 28,29,30,31,32 no-restricted-exports 31,32,48,62,64 no-useless-rename 34 no-unused-expressions 35 guard-for-in 37 for-direction 38 no-param-reassign 39 func-names no-func-assign prefer-arrow-callback require-yield 39,124 no-inner-declarations 40 no-empty-function 42 no-use-before-define 43 no-dupe-else-if no-else-return no-lonely-if 44 no-import-assign 56 no-label-var 58 no-useless-constructor 59 no-async-promise-executor no-new no-new-native-nonconstructor no-new-wrappers no-promise-executor-return 61 no-loss-of-precision 63 no-dupe-keys sort-keys 63,65 object-shorthand 70 no-div-regex no-empty-character-class 70,76,118 no-useless-escape 71 no-constructor-return no-setter-return no-useless-return 72 no-sequences 74 no-empty-static-block 75 no-caller 76 no-multi-str no-nonoctal-decimal-escape no-template-curly-in-string 76,118 no-script-url 77 no-case-declarations 78 default-case default-case-last no-duplicate-case no-fallthrough 120 no-throw-literal 121 no-useless-catch preserve-caught-error 122 no-delete-var no-void valid-typeof 123 no-plusplus 124 block-scoped-var init-declarations no-var prefer-const sort-vars vars-on-top 125 no-const-assign no-unassigned-vars 127 no-with",
  ],
  [Plugin.TypeScript, When.Once, "ban-ts-comment ban-tslint-comment prefer-ts-expect-error triple-slash-reference"],
  [
    Plugin.TypeScript,
    When.Entering,
    "0,4,39,69,125 no-inferrable-types 0,38,58,69 explicit-member-accessibility 0,38,69,125 consistent-generic-constructors 4,39 explicit-function-return-type 5,11 no-confusing-non-null-assertion 5,125 no-this-alias 15,20,40,68,93,97,111 adjacent-overload-signatures 17 no-var-requires 17,90 no-require-imports 20 no-extraneous-class 20,58 parameter-properties 20,68,93,97,111 unified-signatures 20,93 no-unsafe-declaration-merging 20,93,96 no-misused-new 21 class-literal-property-style 29,30,32,88 explicit-module-boundary-types 30,93,108 consistent-type-definitions 30,93,108,109 prefer-function-type 32 no-useless-empty-export 37 prefer-for-of 44 no-import-type-side-effects 44,48,91 consistent-type-imports 57 no-non-null-asserted-nullish-coalescing 58 no-unnecessary-parameter-property-assignment 69,81,125 prefer-as-const 79 no-explicit-any 79,82,83,84,94,99,101,102,103,105,106,107,111,113,114,115,116 no-restricted-types 80,113 array-type 81,110 consistent-type-assertions 84,94,113 no-unsafe-function-type no-wrapper-object-types 85 no-duplicate-enum-values prefer-enum-initializers 87 prefer-literal-enum-member 93 no-empty-interface 93,95,111,113 consistent-indexed-object-style 93,111 no-empty-object-type 96,104 method-signature-style 98 no-namespace prefer-namespace-keyword 100 no-extra-non-null-assertion no-non-null-asserted-optional-chain no-non-null-assertion 111,113 ban-types 112 no-unnecessary-type-constraint 116 no-invalid-void-type 122 no-dynamic-delete",
  ],
  [
    Plugin.TypeScript,
    When.Last,
    "await-thenable consistent-return consistent-type-exports dot-notation no-array-delete no-base-to-string no-confusing-void-expression no-deprecated no-duplicate-type-constituents no-floating-promises no-for-in-array no-generated-empty-object-type no-implied-eval no-meaningless-void-operator no-misused-promises no-misused-spread no-mixed-enums no-redundant-type-constituents no-unnecessary-boolean-literal-compare no-unnecessary-condition no-unnecessary-qualifier no-unnecessary-template-expression no-unnecessary-type-arguments no-unnecessary-type-assertion no-unnecessary-type-conversion no-unnecessary-type-parameters no-unsafe-argument no-unsafe-assignment no-unsafe-call no-unsafe-enum-comparison no-unsafe-member-access no-unsafe-return no-unsafe-type-assertion no-unsafe-unary-minus no-useless-default-assignment non-nullable-type-assertion-style only-throw-error prefer-find prefer-includes prefer-nullish-coalescing prefer-optional-chain prefer-promise-reject-errors prefer-readonly prefer-readonly-parameter-types prefer-reduce-type-parameter prefer-regexp-exec prefer-return-this-type prefer-string-starts-ends-with promise-function-async related-getter-setter-pairs require-array-sort-compare require-await restrict-plus-operands restrict-template-expressions return-await strict-boolean-expressions strict-void-return switch-exhaustiveness-check unbound-method use-unknown-in-catch-callback-variable",
  ],
  [
    Plugin.Jest,
    When.Once,
    "consistent-test-it max-expects max-nested-describe no-commented-out-tests no-confusing-set-timeout no-duplicate-hooks no-export no-identical-title no-large-snapshots no-mocks-import no-standalone-expect prefer-each prefer-expect-assertions prefer-hooks-in-order prefer-hooks-on-top prefer-importing-jest-globals prefer-snapshot-hint require-top-level-describe valid-expect 5,17 no-jasmine-globals",
  ],
  [
    Plugin.Jest,
    When.Entering,
    "5 prefer-spy-on 17 prefer-mock-promise-shorthand prefer-mock-return-shorthand 17,68 require-hook 22,75 no-deprecated-functions 23,43,57,78 no-conditional-in-test 71 no-test-return-statement 81,110 prefer-jest-mocked",
  ],
  [
    Plugin.Jest,
    When.AtTheEnd,
    "expect-expect no-alias-methods no-conditional-expect no-disabled-tests no-done-callback no-focused-tests no-hooks no-interpolation-in-snapshots no-restricted-jest-methods no-restricted-matchers no-test-prefixes no-unneeded-async-expect-function no-untyped-mock-factory padding-around-after-all-blocks padding-around-test-blocks prefer-called-with prefer-comparison-matcher prefer-ending-with-an-expect prefer-equality-matcher prefer-expect-resolves prefer-lowercase-title prefer-strict-equal prefer-to-be prefer-to-contain prefer-to-have-been-called prefer-to-have-been-called-times prefer-to-have-length prefer-todo require-to-throw-message valid-describe-callback valid-expect-in-promise valid-title",
  ],
  [
    Plugin.React,
    When.Once,
    "capitalized-calls display-name error-boundaries exhaustive-effect-dependencies globals hooks immutability incompatible-library invariant jsx-filename-extension memo-dependencies no-deriving-state-in-effects no-multi-comp only-export-components preserve-manual-memoization purity refs rule-suppression set-state-in-effect set-state-in-render static-components syntax todo unsupported-syntax use-memo void-use-memo",
  ],
  [
    Plugin.React,
    When.Entering,
    "2,50,51 jsx-key 4,17,20,39 no-unstable-nested-components 4,39 function-component-definition require-render-return 5,69 state-in-constructor 5,123 no-direct-mutation-state 6 no-object-type-as-default-prop 17 exhaustive-deps forward-ref-uses-ref hook-use-state no-clone-element no-did-mount-set-state no-did-update-set-state no-find-dom-node no-is-mounted no-react-children no-render-return-value no-set-state no-will-update-set-state rules-of-hooks 17,20 prefer-es6-class 17,49 no-children-prop 17,50 no-array-index-key no-danger no-danger-with-children style-prop-object void-dom-elements-no-children 17,52 button-has-type checked-requires-onchange-or-readonly forbid-elements iframe-missing-sandbox no-namespace 20 no-redundant-should-component-update prefer-function-component 22,49,66,75 no-string-refs 49 jsx-handler-names 50 self-closing-comp 50,51 jsx-curly-brace-presence jsx-fragments jsx-max-depth jsx-no-literals jsx-no-useless-fragment 51,52 react-in-jsx-scope 52 forbid-component-props forbid-dom-props jsx-boolean-value jsx-no-constructed-context-values jsx-no-duplicate-props jsx-no-script-url jsx-no-target-blank jsx-no-undef jsx-pascal-case jsx-props-no-spread-multi no-unknown-property 53 jsx-props-no-spreading 54 jsx-no-comment-textnodes no-unescaped-entities 58,65 no-unsafe 119 no-this-in-sfc",
  ],
  [Plugin.ReactPerf, When.Entering, "49 jsx-no-jsx-as-prop jsx-no-new-array-as-prop jsx-no-new-function-as-prop jsx-no-new-object-as-prop"],
  [
    Plugin.Unicorn,
    When.Once,
    "consistent-function-scoping filename-case no-abusive-eslint-disable no-empty-file 17,22,66,75 prefer-number-properties",
  ],
  [
    Plugin.Unicorn,
    When.Entering,
    "1,3 no-unreadable-array-destructuring 2,63 no-useless-spread 4,39 prefer-native-coercion-functions 5 no-document-cookie prefer-add-event-listener 5,11,17,122 prefer-date-now 5,11,122 prefer-math-trunc 5,17,22,125 prefer-array-find 5,17,29,31,32,58,63,69 no-thenable 5,30 no-anonymous-default-export 5,124 prefer-default-parameters 5,125 no-this-assignment 7,8,13,75 prefer-dom-node-text-content 9 no-unnecessary-await 10,61 number-literal-case numeric-separators-style 11 consistent-existence-index-check no-instanceof-array no-instanceof-builtins no-negation-in-equality-check no-typeof-undefined prefer-includes 11,17 prefer-array-some prefer-modern-math-apis 13,75 prefer-keyboard-event-key 15,20,40,63,74 empty-brace-spaces 17 explicit-timer-delay no-array-callback-reference no-array-fill-with-reference-type no-array-for-each no-array-method-this-argument no-array-reduce no-array-reverse no-array-sort no-await-in-promise-methods no-confusing-array-with no-console-spaces no-invalid-remove-event-listener no-length-as-slice-end no-magic-array-flat-depth no-process-exit no-single-promise-in-promise-methods no-unnecessary-array-flat-depth no-unnecessary-array-splice-count no-unnecessary-slice-end no-unreadable-iife no-useless-error-capture-stack-trace no-useless-promise-resolve-reject prefer-array-flat prefer-array-flat-map prefer-array-index-of prefer-bigint-literals prefer-blob-reading-methods prefer-dom-node-append prefer-dom-node-dataset prefer-dom-node-remove prefer-modern-dom-apis prefer-negative-index prefer-number-coercion prefer-object-from-entries prefer-prototype-methods prefer-query-selector prefer-reflect-apply prefer-regexp-test prefer-spread prefer-string-replace-all prefer-string-slice prefer-string-starts-ends-with prefer-string-trim-start-end prefer-structured-clone prefer-top-level-await require-array-join-separator require-number-to-fixed-digits-argument require-post-message-target-origin throw-new-error 17,18 catch-error-name 17,22 prefer-at 17,31,44,46,90 prefer-node-protocol 17,36,59,73,128 no-useless-iterator-to-array 17,42 no-useless-undefined 17,59 error-message max-nested-calls new-for-builtins no-invalid-fetch-options 18 prefer-optional-catch-binding 20 custom-error-definition no-static-only-class prefer-class-fields 20,59 prefer-event-target 22,66,75 no-await-expression-member 23 consistent-empty-array-spread no-nested-ternary prefer-logical-operator-over-ternary prefer-math-min-max 23,43 no-negated-condition prefer-classlist-toggle 26,42,71 prefer-module 28,31,34,44,46,125 import-style 28,31,44,46 require-module-attributes 31,32,44 require-module-specifiers 34 no-immediate-mutation prefer-single-call 38 no-object-as-default-parameter 42 prefer-global-this 43 no-lonely-if prefer-ternary 44 consistent-assert prefer-export-from 47 prefer-import-meta-properties 54,76 text-encoding-identifier-case 57 no-useless-fallback-in-spread no-useless-length-check 59 consistent-date-clone no-new-array no-new-buffer no-useless-collection-argument prefer-response-static-json relative-url-style 60 no-null 61 no-zero-fractions 70,76,118 escape-case no-hex-escape 75 explicit-length-check prefer-code-point prefer-set-size 76 prefer-string-raw 77 switch-case-break-position 78 no-useless-switch-case switch-case-braces 118 consistent-template-literal-escape 119 no-accessor-recursion 120 prefer-type-error 125 prefer-set-has",
  ],
  [
    Plugin.JsxA11y,
    When.Entering,
    "49 aria-props aria-proptypes 50 anchor-ambiguous-text anchor-has-content anchor-is-valid aria-role control-has-associated-label label-has-associated-control no-autofocus 52 alt-text aria-activedescendant-has-tabindex aria-unsupported-elements autocomplete-valid click-events-have-key-events heading-has-content html-has-lang iframe-has-title img-redundant-alt interactive-supports-focus lang media-has-caption mouse-events-have-key-events no-access-key no-aria-hidden-on-focusable no-distracting-elements no-interactive-element-to-noninteractive-role no-noninteractive-element-interactions no-noninteractive-element-to-interactive-role no-noninteractive-tabindex no-redundant-roles no-static-element-interactions prefer-tag-over-role role-has-required-aria-props role-supports-aria-props scope tabindex-no-positive",
  ],
  [Plugin.Oxc, When.Once, "no-barrel-file"],
  [
    Plugin.Oxc,
    When.Entering,
    "4,39 no-async-await only-used-in-recursion 5 misrefactored-assign-op 5,11 bad-bitwise-operator 11 bad-char-at-comparison bad-comparison-sequence bad-object-literal-comparison erasing-op 11,57 const-comparisons 14,62,73 no-rest-spread-properties 17 bad-match-all-arg bad-min-max-func bad-replace-all-arg no-async-endpoint-handlers no-map-spread number-arg-out-of-range 19 no-optional-chaining 22,75 bad-array-method-on-arguments 29,30,33 no-this-in-exported-function 43 branches-sharing-code 57 double-comparisons 59 missing-throw uninvoked-array-callback 61 approx-constant 73 no-accumulating-spread 86 no-const-enum",
  ],
  [Plugin.Nextjs, When.Once, "no-async-client-component"],
  [
    Plugin.Nextjs,
    When.Entering,
    "29 no-typos 44 no-document-import-in-page no-duplicate-head no-head-import-in-document no-script-component-in-head no-title-in-document-head 45 inline-script-id 52 google-font-display google-font-preconnect next-script-for-ga no-before-interactive-script-outside-document no-css-tags no-head-element no-html-link-for-pages no-img-element no-page-custom-font no-styled-jsx-in-document no-sync-scripts no-unwanted-polyfillio 124 no-assign-module-variable",
  ],
  [
    Plugin.Promise,
    When.Entering,
    "4,17,39 prefer-await-to-callbacks 4,39 always-return 17 no-callback-in-promise no-nesting no-promise-in-callback no-return-in-finally no-return-wrap prefer-await-to-then valid-params 22,66,75 spec-only 34 catch-or-return prefer-catch 59 avoid-new no-multiple-resolved no-new-statics param-names",
  ],
  [
    Plugin.Vitest,
    When.Once,
    "consistent-test-filename consistent-test-it max-expects max-nested-describe no-commented-out-tests no-duplicate-hooks no-identical-title no-import-node-test no-large-snapshots no-mocks-import no-standalone-expect prefer-each prefer-expect-assertions prefer-hooks-in-order prefer-hooks-on-top prefer-importing-vitest-globals prefer-snapshot-hint require-test-timeout require-top-level-describe valid-expect",
  ],
  [
    Plugin.Vitest,
    When.Entering,
    "5 prefer-spy-on 15,68 prefer-called-exactly-once-with 17 prefer-mock-promise-shorthand prefer-mock-return-shorthand 17,44 consistent-vitest-vi 17,68 require-hook 23,43,57,78 no-conditional-in-test 44,124 no-importing-vitest-globals 71 no-test-return-statement",
  ],
  [
    Plugin.Vitest,
    When.AtTheEnd,
    "consistent-each-for expect-expect hoisted-apis-on-top no-alias-methods no-conditional-expect no-conditional-tests no-disabled-tests no-focused-tests no-hooks no-interpolation-in-snapshots no-restricted-matchers no-restricted-vi-methods no-test-prefixes no-unneeded-async-expect-function padding-around-after-all-blocks padding-around-test-blocks prefer-called-once prefer-called-times prefer-called-with prefer-comparison-matcher prefer-describe-function-title prefer-equality-matcher prefer-expect-resolves prefer-expect-type-of prefer-import-in-mock prefer-lowercase-title prefer-strict-boolean-matchers prefer-strict-equal prefer-to-be prefer-to-be-falsy prefer-to-be-object prefer-to-be-truthy prefer-to-contain prefer-to-have-been-called-times prefer-to-have-length prefer-todo require-awaited-expect-poll require-local-test-context-for-concurrent-snapshots require-mock-type-parameters require-to-throw-message valid-describe-callback valid-expect-in-promise valid-title warn-todo",
  ],
  [Plugin.Node, When.Once, "exports-style"],
  [
    Plugin.Node,
    When.Entering,
    "4,39 handle-callback-err 5 no-exports-assign 9,36,124 no-top-level-await 11,118 no-path-concat 17 callback-return global-require no-sync 22,75 no-process-env 59 no-new-require 124 no-mixed-requires",
  ],
  [Plugin.ReactHooks, When.Entering, "17 exhaustive-deps rules-of-hooks"],
];
