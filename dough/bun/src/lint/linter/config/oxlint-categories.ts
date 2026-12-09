"use on demand";
"use among threads";

/** For each category: oxlint's plugin names, each with its space-separated rule names in that category. */
export const CATEGORIES: Lasting<[string, Lasting<[string, string][]>][]> = [
  [
    "correctness",
    [
      [
        "eslint",
        "constructor-super for-direction getter-return no-async-promise-executor no-caller no-class-assign no-compare-neg-zero no-cond-assign no-const-assign no-constant-binary-expression no-constant-condition no-control-regex no-debugger no-delete-var no-dupe-class-members no-dupe-else-if no-dupe-keys no-duplicate-case no-empty-character-class no-empty-pattern no-empty-static-block no-eval no-ex-assign no-extra-boolean-cast no-func-assign no-global-assign no-import-assign no-invalid-regexp no-irregular-whitespace no-iterator no-loss-of-precision no-misleading-character-class no-new-native-nonconstructor no-nonoctal-decimal-escape no-obj-calls no-self-assign no-setter-return no-shadow-restricted-names no-sparse-arrays no-this-before-super no-unassigned-vars no-unreachable no-unsafe-finally no-unsafe-negation no-unsafe-optional-chaining no-unused-expressions no-unused-labels no-unused-private-class-members no-unused-vars no-useless-backreference no-useless-catch no-useless-escape no-useless-rename no-with require-yield use-isnan valid-typeof",
      ],
      [
        "typescript",
        "await-thenable no-array-delete no-base-to-string no-duplicate-enum-values no-duplicate-type-constituents no-extra-non-null-assertion no-floating-promises no-for-in-array no-implied-eval no-meaningless-void-operator no-misused-new no-misused-spread no-non-null-asserted-optional-chain no-redundant-type-constituents no-this-alias no-unnecessary-parameter-property-assignment no-unsafe-declaration-merging no-unsafe-unary-minus no-useless-default-assignment no-useless-empty-export no-wrapper-object-types prefer-as-const prefer-namespace-keyword require-array-sort-compare restrict-template-expressions triple-slash-reference unbound-method",
      ],
      [
        "react",
        "error-boundaries exhaustive-deps forward-ref-uses-ref globals immutability incompatible-library jsx-key jsx-no-duplicate-props jsx-no-undef jsx-props-no-spread-multi no-children-prop no-danger-with-children no-did-mount-set-state no-did-update-set-state no-direct-mutation-state no-find-dom-node no-is-mounted no-render-return-value no-string-refs no-this-in-sfc no-unsafe no-will-update-set-state preserve-manual-memoization purity refs set-state-in-effect set-state-in-render static-components use-memo void-dom-elements-no-children void-use-memo",
      ],
      ["import", "default namespace"],
      [
        "oxc",
        "bad-array-method-on-arguments bad-char-at-comparison bad-comparison-sequence bad-match-all-arg bad-min-max-func bad-object-literal-comparison bad-replace-all-arg const-comparisons double-comparisons erasing-op missing-throw number-arg-out-of-range only-used-in-recursion uninvoked-array-callback",
      ],
      [
        "unicorn",
        "no-await-in-promise-methods no-empty-file no-invalid-fetch-options no-invalid-remove-event-listener no-new-array no-single-promise-in-promise-methods no-thenable no-unnecessary-await no-useless-fallback-in-spread no-useless-length-check no-useless-spread prefer-set-size prefer-string-starts-ends-with",
      ],
      [
        "jsx_a11y",
        "alt-text anchor-has-content anchor-is-valid aria-activedescendant-has-tabindex aria-props aria-proptypes aria-role aria-unsupported-elements autocomplete-valid click-events-have-key-events control-has-associated-label heading-has-content html-has-lang iframe-has-title img-redundant-alt interactive-supports-focus label-has-associated-control lang media-has-caption mouse-events-have-key-events no-access-key no-aria-hidden-on-focusable no-autofocus no-distracting-elements no-interactive-element-to-noninteractive-role no-noninteractive-element-interactions no-noninteractive-element-to-interactive-role no-noninteractive-tabindex no-redundant-roles no-static-element-interactions prefer-tag-over-role role-has-required-aria-props role-supports-aria-props scope tabindex-no-positive",
      ],
      [
        "nextjs",
        "google-font-display google-font-preconnect inline-script-id next-script-for-ga no-assign-module-variable no-async-client-component no-before-interactive-script-outside-document no-css-tags no-document-import-in-page no-duplicate-head no-head-element no-head-import-in-document no-html-link-for-pages no-img-element no-page-custom-font no-script-component-in-head no-styled-jsx-in-document no-sync-scripts no-title-in-document-head no-typos no-unwanted-polyfillio",
      ],
      ["promise", "no-callback-in-promise no-new-statics valid-params"],
      [
        "jest",
        "expect-expect no-conditional-expect no-disabled-tests no-export no-focused-tests no-standalone-expect prefer-snapshot-hint require-to-throw-message valid-describe-callback valid-expect valid-expect-in-promise valid-title",
      ],
      [
        "vitest",
        "expect-expect hoisted-apis-on-top no-conditional-expect no-conditional-tests no-disabled-tests no-focused-tests no-standalone-expect prefer-snapshot-hint require-awaited-expect-poll require-local-test-context-for-concurrent-snapshots require-mock-type-parameters require-to-throw-message valid-describe-callback valid-expect valid-expect-in-promise valid-title warn-todo",
      ],
    ],
  ],
  [
    "suspicious",
    [
      [
        "eslint",
        "block-scoped-var no-extend-native no-extra-bind no-implied-eval no-new no-shadow no-underscore-dangle no-unexpected-multiline no-unmodified-loop-condition no-unneeded-ternary no-useless-concat no-useless-constructor preserve-caught-error",
      ],
      [
        "typescript",
        "consistent-return no-confusing-non-null-assertion no-extraneous-class no-generated-empty-object-type no-unnecessary-boolean-literal-compare no-unnecessary-template-expression no-unnecessary-type-arguments no-unnecessary-type-assertion no-unnecessary-type-constraint no-unnecessary-type-conversion no-unnecessary-type-parameters no-unsafe-enum-comparison no-unsafe-type-assertion",
      ],
      [
        "react",
        "capitalized-calls exhaustive-effect-dependencies hooks iframe-missing-sandbox jsx-no-comment-textnodes jsx-no-script-url memo-dependencies no-namespace no-unstable-nested-components react-in-jsx-scope style-prop-object",
      ],
      [
        "import",
        "no-absolute-path no-empty-named-blocks no-named-as-default no-named-as-default-member no-self-import no-unassigned-import",
      ],
      ["node", "no-exports-assign"],
      ["oxc", "approx-constant misrefactored-assign-op no-async-endpoint-handlers no-this-in-exported-function"],
      [
        "unicorn",
        "consistent-function-scoping no-accessor-recursion no-array-fill-with-reference-type no-array-reverse no-array-sort no-confusing-array-with no-instanceof-builtins prefer-add-event-listener require-module-specifiers require-post-message-target-origin",
      ],
      ["promise", "always-return no-multiple-resolved no-promise-in-callback"],
      ["jest", "no-commented-out-tests"],
      ["vitest", "no-commented-out-tests"],
    ],
  ],
  [
    "pedantic",
    [
      [
        "eslint",
        "accessor-pairs array-callback-return eqeqeq max-classes-per-file max-depth max-lines max-lines-per-function max-nested-callbacks no-array-constructor no-case-declarations no-constructor-return no-else-return no-fallthrough no-inline-comments no-inner-declarations no-lonely-if no-loop-func no-negated-condition no-new-wrappers no-object-constructor no-promise-executor-return no-prototype-builtins no-redeclare no-self-compare no-throw-literal no-useless-return no-warning-comments prefer-promise-reject-errors radix require-await require-unicode-regexp sort-vars symbol-description",
      ],
      [
        "typescript",
        "ban-ts-comment ban-types no-confusing-void-expression no-deprecated no-misused-promises no-mixed-enums no-unsafe-argument no-unsafe-assignment no-unsafe-call no-unsafe-function-type no-unsafe-member-access no-unsafe-return only-throw-error prefer-enum-initializers prefer-includes prefer-nullish-coalescing prefer-promise-reject-errors prefer-readonly-parameter-types prefer-ts-expect-error related-getter-setter-pairs require-await restrict-plus-operands return-await strict-boolean-expressions strict-void-return switch-exhaustiveness-check",
      ],
      [
        "react",
        "checked-requires-onchange-or-readonly display-name jsx-no-target-blank jsx-no-useless-fragment no-unescaped-entities rules-of-hooks",
      ],
      ["import", "max-dependencies"],
      ["oxc", "branches-sharing-code"],
      [
        "unicorn",
        "consistent-assert consistent-empty-array-spread escape-case explicit-length-check new-for-builtins no-array-callback-reference no-hex-escape no-immediate-mutation no-instanceof-array no-lonely-if no-negated-condition no-negation-in-equality-check no-new-buffer no-object-as-default-parameter no-static-only-class no-this-assignment no-typeof-undefined no-unnecessary-array-flat-depth no-unnecessary-array-splice-count no-unnecessary-slice-end no-unreadable-iife no-useless-promise-resolve-reject no-useless-switch-case no-useless-undefined prefer-array-flat prefer-array-some prefer-at prefer-blob-reading-methods prefer-code-point prefer-date-now prefer-dom-node-append prefer-dom-node-dataset prefer-dom-node-remove prefer-event-target prefer-import-meta-properties prefer-math-min-max prefer-math-trunc prefer-native-coercion-functions prefer-number-coercion prefer-prototype-methods prefer-query-selector prefer-regexp-test prefer-single-call prefer-string-replace-all prefer-string-slice prefer-top-level-await prefer-type-error require-number-to-fixed-digits-argument",
      ],
      ["jest", "no-conditional-in-test"],
      ["vitest", "no-conditional-in-test"],
    ],
  ],
  [
    "perf",
    [
      ["eslint", "no-await-in-loop no-useless-call"],
      ["react", "jsx-no-constructed-context-values no-array-index-key no-deriving-state-in-effects no-object-type-as-default-prop"],
      ["oxc", "no-accumulating-spread no-map-spread"],
      ["unicorn", "prefer-array-find prefer-array-flat-map prefer-set-has"],
      ["react_perf", "jsx-no-jsx-as-prop jsx-no-new-array-as-prop jsx-no-new-function-as-prop jsx-no-new-object-as-prop"],
    ],
  ],
  [
    "style",
    [
      [
        "eslint",
        "arrow-body-style capitalized-comments curly default-case-last default-param-last func-name-matching func-names func-style grouped-accessor-pairs guard-for-in id-denylist id-length id-match init-declarations logical-assignment-operators max-params max-statements new-cap no-continue no-duplicate-imports no-extra-label no-implicit-coercion no-label-var no-labels no-lone-blocks no-magic-numbers no-multi-assign no-multi-str no-nested-ternary no-new-func no-return-assign no-script-url no-template-curly-in-string no-ternary no-useless-computed-key object-shorthand one-var operator-assignment prefer-arrow-callback prefer-const prefer-destructuring prefer-exponentiation-operator prefer-named-capture-group prefer-numeric-literals prefer-object-has-own prefer-object-spread prefer-regex-literals prefer-rest-params prefer-spread prefer-template sort-imports sort-keys vars-on-top yoda",
      ],
      [
        "typescript",
        "adjacent-overload-signatures array-type ban-tslint-comment class-literal-property-style consistent-generic-constructors consistent-indexed-object-style consistent-type-assertions consistent-type-definitions consistent-type-exports consistent-type-imports dot-notation method-signature-style no-empty-interface no-inferrable-types no-unnecessary-qualifier parameter-properties prefer-find prefer-for-of prefer-function-type prefer-readonly prefer-reduce-type-parameter prefer-regexp-exec prefer-return-this-type prefer-string-starts-ends-with unified-signatures",
      ],
      [
        "react",
        "function-component-definition hook-use-state jsx-boolean-value jsx-curly-brace-presence jsx-fragments jsx-handler-names jsx-max-depth jsx-pascal-case jsx-props-no-spreading no-redundant-should-component-update no-set-state prefer-es6-class self-closing-comp state-in-constructor",
      ],
      [
        "import",
        "consistent-type-specifier-style exports-last first group-exports newline-after-import no-anonymous-default-export no-duplicates no-mutable-exports no-named-default no-named-export no-namespace no-nodejs-modules prefer-default-export",
      ],
      ["node", "callback-return exports-style global-require no-mixed-requires no-sync"],
      [
        "unicorn",
        "catch-error-name consistent-date-clone consistent-existence-index-check consistent-template-literal-escape custom-error-definition empty-brace-spaces error-message explicit-timer-delay filename-case max-nested-calls no-array-method-this-argument no-await-expression-member no-console-spaces no-nested-ternary no-null no-unreadable-array-destructuring no-useless-collection-argument no-zero-fractions number-literal-case numeric-separators-style prefer-array-index-of prefer-bigint-literals prefer-class-fields prefer-classlist-toggle prefer-default-parameters prefer-dom-node-text-content prefer-export-from prefer-global-this prefer-includes prefer-keyboard-event-key prefer-logical-operator-over-ternary prefer-modern-dom-apis prefer-negative-index prefer-object-from-entries prefer-optional-catch-binding prefer-reflect-apply prefer-response-static-json prefer-spread prefer-string-raw prefer-string-trim-start-end prefer-structured-clone prefer-ternary relative-url-style require-array-join-separator require-module-attributes switch-case-braces switch-case-break-position text-encoding-identifier-case throw-new-error",
      ],
      ["promise", "avoid-new no-nesting no-return-wrap param-names prefer-await-to-callbacks prefer-await-to-then prefer-catch"],
      [
        "jest",
        "consistent-test-it max-expects max-nested-describe no-alias-methods no-confusing-set-timeout no-deprecated-functions no-done-callback no-duplicate-hooks no-hooks no-identical-title no-interpolation-in-snapshots no-jasmine-globals no-large-snapshots no-mocks-import no-restricted-jest-methods no-restricted-matchers no-test-prefixes no-test-return-statement no-unneeded-async-expect-function no-untyped-mock-factory padding-around-after-all-blocks padding-around-test-blocks prefer-called-with prefer-comparison-matcher prefer-each prefer-ending-with-an-expect prefer-equality-matcher prefer-expect-assertions prefer-expect-resolves prefer-hooks-in-order prefer-hooks-on-top prefer-importing-jest-globals prefer-jest-mocked prefer-lowercase-title prefer-mock-promise-shorthand prefer-mock-return-shorthand prefer-spy-on prefer-strict-equal prefer-to-be prefer-to-contain prefer-to-have-been-called prefer-to-have-been-called-times prefer-to-have-length prefer-todo require-hook require-top-level-describe",
      ],
      [
        "vitest",
        "consistent-each-for consistent-test-filename consistent-test-it consistent-vitest-vi max-expects max-nested-describe no-alias-methods no-duplicate-hooks no-hooks no-identical-title no-import-node-test no-importing-vitest-globals no-interpolation-in-snapshots no-large-snapshots no-mocks-import no-restricted-matchers no-restricted-vi-methods no-test-prefixes no-test-return-statement no-unneeded-async-expect-function padding-around-after-all-blocks padding-around-test-blocks prefer-called-exactly-once-with prefer-called-once prefer-called-times prefer-called-with prefer-comparison-matcher prefer-describe-function-title prefer-each prefer-equality-matcher prefer-expect-assertions prefer-expect-resolves prefer-expect-type-of prefer-hooks-in-order prefer-hooks-on-top prefer-import-in-mock prefer-importing-vitest-globals prefer-lowercase-title prefer-mock-promise-shorthand prefer-mock-return-shorthand prefer-spy-on prefer-strict-boolean-matchers prefer-strict-equal prefer-to-be prefer-to-be-falsy prefer-to-be-object prefer-to-be-truthy prefer-to-contain prefer-to-have-been-called-times prefer-to-have-length prefer-todo require-hook require-top-level-describe",
      ],
    ],
  ],
  [
    "restriction",
    [
      [
        "eslint",
        "class-methods-use-this complexity default-case no-alert no-bitwise no-console no-div-regex no-empty no-empty-function no-eq-null no-implicit-globals no-param-reassign no-plusplus no-proto no-regex-spaces no-restricted-globals no-restricted-imports no-restricted-properties no-sequences no-undefined no-use-before-define no-var no-void unicode-bom",
      ],
      [
        "typescript",
        "explicit-function-return-type explicit-member-accessibility explicit-module-boundary-types no-dynamic-delete no-empty-object-type no-explicit-any no-import-type-side-effects no-invalid-void-type no-namespace no-non-null-asserted-nullish-coalescing no-non-null-assertion no-require-imports no-restricted-types no-var-requires non-nullable-type-assertion-style prefer-literal-enum-member promise-function-async use-unknown-in-catch-callback-variable",
      ],
      [
        "react",
        "button-has-type forbid-component-props forbid-dom-props forbid-elements invariant jsx-filename-extension jsx-no-literals no-clone-element no-danger no-multi-comp no-react-children no-unknown-property only-export-components prefer-function-component rule-suppression syntax todo unsupported-syntax",
      ],
      [
        "import",
        "extensions no-amd no-commonjs no-cycle no-default-export no-dynamic-require no-relative-parent-imports no-webpack-loader-syntax unambiguous",
      ],
      ["node", "handle-callback-err no-new-require no-path-concat no-process-env no-top-level-await"],
      ["oxc", "bad-bitwise-operator no-async-await no-barrel-file no-const-enum no-optional-chaining no-rest-spread-properties"],
      [
        "unicorn",
        "import-style no-abusive-eslint-disable no-anonymous-default-export no-array-for-each no-array-reduce no-document-cookie no-length-as-slice-end no-magic-array-flat-depth no-process-exit no-useless-error-capture-stack-trace prefer-modern-math-apis prefer-module prefer-node-protocol prefer-number-properties",
      ],
      ["jsx_a11y", "anchor-ambiguous-text"],
      ["promise", "catch-or-return spec-only"],
      ["vitest", "require-test-timeout"],
    ],
  ],
  [
    "nursery",
    [
      ["eslint", "no-restricted-exports no-undef no-unreachable-loop no-useless-assignment"],
      ["typescript", "no-unnecessary-condition prefer-optional-chain"],
      ["react", "require-render-return"],
      ["import", "export named"],
      ["unicorn", "no-useless-iterator-to-array"],
      ["promise", "no-return-in-finally"],
    ],
  ],
];

/**
 * The plugins with no built-in rules, under oxlint's names, each with the categories it has rules in and
 * its rule names, both space-separated.
 */
export const NOT_BUILT_IN: Lasting<[string, string, string][]> = [
  [
    "jsdoc",
    "correctness pedantic style restriction",
    "check-access check-property-names check-tag-names empty-tags implements-on-classes no-blank-blocks no-defaults require-param require-param-description require-param-name require-param-type require-property require-property-description require-property-name require-property-type require-returns require-returns-description require-returns-type require-throws-description require-throws-type require-yields require-yields-description require-yields-type",
  ],
  [
    "vue",
    "correctness suspicious style restriction",
    "component-definition-name-casing define-emits-declaration define-props-declaration define-props-destructuring max-props next-tick-style no-arrow-functions-in-watch no-async-in-computed-properties no-computed-properties-in-data no-deprecated-data-object-declaration no-deprecated-delete-set no-deprecated-destroyed-lifecycle no-deprecated-events-api no-deprecated-model-definition no-deprecated-props-default-this no-deprecated-vue-config-keycodes no-dupe-keys no-export-in-script-setup no-expose-after-await no-import-compiler-macros no-lifecycle-after-await no-multiple-slot-args no-required-prop-with-default no-reserved-component-names no-reserved-keys no-reserved-props no-shared-component-data no-side-effects-in-computed-properties no-this-in-before-route-enter no-watch-after-await prefer-import-from-vue prop-name-casing require-default-export require-default-prop require-direct-export require-prop-type-constructor require-prop-types require-render-return require-slots-as-functions require-typed-ref return-in-computed-property return-in-emits-validator valid-define-emits valid-define-options valid-define-props valid-next-tick",
  ],
];

/** The rules that only run on TypeScript files: oxlint's plugin names, each with its space-separated rule names. */
export const TYPESCRIPT_ONLY: Lasting<[string, string][]> = [
  ["jest", "no-untyped-mock-factory"],
  [
    "typescript",
    "adjacent-overload-signatures array-type ban-ts-comment ban-types consistent-generic-constructors consistent-indexed-object-style consistent-type-assertions consistent-type-definitions consistent-type-imports explicit-function-return-type explicit-member-accessibility explicit-module-boundary-types method-signature-style no-confusing-non-null-assertion no-duplicate-enum-values no-empty-interface no-empty-object-type no-explicit-any no-extra-non-null-assertion no-import-type-side-effects no-invalid-void-type no-misused-new no-namespace no-non-null-asserted-nullish-coalescing no-non-null-asserted-optional-chain no-non-null-assertion no-restricted-types no-this-alias no-unnecessary-type-constraint no-unsafe-declaration-merging no-unsafe-function-type no-wrapper-object-types parameter-properties prefer-as-const prefer-enum-initializers prefer-function-type prefer-literal-enum-member prefer-namespace-keyword prefer-ts-expect-error triple-slash-reference unified-signatures",
  ],
];

/** The rules that don't run on TypeScript files: oxlint's plugin names, each with its space-separated rule names. */
export const NOT_TYPESCRIPT: Lasting<[string, string][]> = [["eslint", "getter-return"]];

/** The rules that don't run on declaration files: oxlint's plugin names, each with its space-separated rule names. */
export const NOT_DECLARATIONS: Lasting<[string, string][]> = [
  ["eslint", "no-unused-vars"],
  ["typescript", "no-useless-empty-export"],
  ["unicorn", "consistent-function-scoping prefer-string-raw"],
];

/** The rules that have neither a fix nor a suggestion: oxlint's plugin names, each with its space-separated rule names. */
export const WITHOUT_FIX: Lasting<[string, string][]> = [
  [
    "eslint",
    "accessor-pairs array-callback-return block-scoped-var class-methods-use-this complexity constructor-super default-case default-case-last default-param-last func-name-matching func-style getter-return grouped-accessor-pairs guard-for-in id-denylist id-length id-match init-declarations logical-assignment-operators max-classes-per-file max-depth max-lines max-lines-per-function max-nested-callbacks max-params max-statements new-cap no-alert no-async-promise-executor no-await-in-loop no-bitwise no-caller no-class-assign no-cond-assign no-const-assign no-constant-binary-expression no-constant-condition no-constructor-return no-continue no-control-regex no-delete-var no-dupe-class-members no-dupe-else-if no-dupe-keys no-duplicate-case no-duplicate-imports no-empty-character-class no-empty-pattern no-eval no-ex-assign no-extend-native no-extra-bind no-fallthrough no-func-assign no-global-assign no-implicit-globals no-implied-eval no-import-assign no-inline-comments no-inner-declarations no-invalid-regexp no-irregular-whitespace no-label-var no-labels no-lone-blocks no-lonely-if no-loop-func no-loss-of-precision no-magic-numbers no-multi-assign no-multi-str no-nested-ternary no-new no-new-func no-new-native-nonconstructor no-obj-calls no-object-constructor no-param-reassign no-promise-executor-return no-proto no-prototype-builtins no-redeclare no-restricted-exports no-restricted-globals no-restricted-imports no-restricted-properties no-return-assign no-script-url no-self-assign no-self-compare no-sequences no-setter-return no-shadow no-shadow-restricted-names no-sparse-arrays no-template-curly-in-string no-ternary no-this-before-super no-unassigned-vars no-undef no-undefined no-underscore-dangle no-unmodified-loop-condition no-unreachable no-unreachable-loop no-unsafe-finally no-unsafe-optional-chaining no-unused-expressions no-unused-private-class-members no-use-before-define no-useless-assignment no-useless-backreference no-useless-call no-useless-catch no-useless-concat no-useless-return no-warning-comments no-with prefer-named-capture-group prefer-promise-reject-errors prefer-regex-literals prefer-rest-params prefer-spread require-unicode-regexp require-yield symbol-description vars-on-top",
  ],
  [
    "typescript",
    "adjacent-overload-signatures ban-types explicit-function-return-type explicit-module-boundary-types method-signature-style no-duplicate-enum-values no-dynamic-delete no-empty-interface no-invalid-void-type no-misused-new no-namespace no-non-null-assertion no-require-imports no-this-alias no-unsafe-declaration-merging no-unsafe-function-type no-var-requires parameter-properties prefer-for-of prefer-literal-enum-member triple-slash-reference unified-signatures",
  ],
];

/** The rules that have suggestions but no fix: oxlint's plugin names, each with its space-separated rule names. */
export const ONLY_SUGGESTIONS: Lasting<[string, string][]> = [
  [
    "eslint",
    "no-case-declarations no-console no-debugger no-empty no-empty-function no-empty-static-block no-iterator no-misleading-character-class no-nonoctal-decimal-escape no-plusplus no-throw-literal no-useless-constructor no-void",
  ],
  [
    "typescript",
    "class-literal-property-style no-confusing-non-null-assertion no-empty-object-type no-inferrable-types no-non-null-asserted-nullish-coalescing no-non-null-asserted-optional-chain no-unnecessary-parameter-property-assignment no-unnecessary-type-constraint prefer-enum-initializers",
  ],
];
