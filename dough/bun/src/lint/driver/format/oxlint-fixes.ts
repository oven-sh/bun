"use on demand";
"use among threads";

/**
 * For each `fix` value in `oxlint --rules -f json` except `none`: oxlint's plugin names, each with the
 * space-separated names of its rules that have that value.
 */
export const FIXES: Lasting<[string, Lasting<[string, string][]>][]> = [
  [
    "conditional_dangerous_fix",
    [
      ["eslint", "eqeqeq radix"],
      ["typescript", "consistent-type-definitions"],
      ["unicorn", "no-null prefer-array-flat"],
    ],
  ],
  ["conditional_dangerous_fix_or_suggestion", [["eslint", "no-unused-vars"]]],
  [
    "conditional_fix",
    [
      [
        "eslint",
        "no-else-return no-useless-computed-key no-var one-var prefer-const prefer-destructuring prefer-numeric-literals prefer-object-has-own preserve-caught-error sort-imports sort-keys sort-vars use-isnan valid-typeof",
      ],
      ["import", "consistent-type-specifier-style no-duplicates"],
      ["jest", "no-jasmine-globals no-untyped-mock-factory prefer-jest-mocked prefer-mock-promise-shorthand valid-title"],
      ["jsx_a11y", "aria-props"],
      [
        "typescript",
        "ban-ts-comment consistent-indexed-object-style consistent-type-imports no-explicit-any prefer-as-const prefer-function-type promise-function-async",
      ],
      [
        "unicorn",
        "explicit-length-check no-nested-ternary no-single-promise-in-promise-methods no-unnecessary-await no-useless-fallback-in-spread prefer-dom-node-dataset prefer-dom-node-text-content prefer-query-selector prefer-spread prefer-string-slice require-array-join-separator",
      ],
      ["vitest", "prefer-mock-promise-shorthand valid-title"],
    ],
  ],
  [
    "conditional_safe_fix_or_suggestion",
    [
      ["eslint", "func-names no-compare-neg-zero no-extra-boolean-cast"],
      ["typescript", "consistent-type-assertions explicit-member-accessibility"],
      ["unicorn", "prefer-class-fields"],
    ],
  ],
  [
    "conditional_suggestion",
    [
      ["eslint", "no-console no-plusplus no-throw-literal"],
      ["jsx_a11y", "anchor-has-content"],
      ["oxc", "no-map-spread"],
      ["react", "function-component-definition jsx-no-target-blank"],
      ["typescript", "class-literal-property-style no-empty-object-type switch-exhaustiveness-check"],
      ["unicorn", "no-instanceof-builtins no-unreadable-iife"],
    ],
  ],
  [
    "fixable_dangerous_fix",
    [
      ["eslint", "for-direction no-eq-null no-unexpected-multiline no-unneeded-ternary operator-assignment require-await"],
      ["oxc", "erasing-op only-used-in-recursion"],
      [
        "unicorn",
        "no-await-expression-member no-static-only-class no-useless-spread prefer-code-point prefer-number-properties prefer-set-has",
      ],
      ["vitest", "prefer-called-exactly-once-with"],
    ],
  ],
  [
    "fixable_dangerous_fix_or_suggestion",
    [
      ["react", "exhaustive-deps"],
      ["typescript", "prefer-optional-chain"],
      ["unicorn", "prefer-at"],
    ],
  ],
  [
    "fixable_dangerous_suggestion",
    [
      ["jsx_a11y", "tabindex-no-positive"],
      ["typescript", "no-extraneous-class"],
      ["unicorn", "no-new-array"],
    ],
  ],
  [
    "fixable_fix",
    [
      [
        "eslint",
        "arrow-body-style capitalized-comments curly no-array-constructor no-div-regex no-extra-label no-implicit-coercion no-negated-condition no-new-wrappers no-regex-spaces no-unsafe-negation no-unused-labels no-useless-escape no-useless-rename object-shorthand prefer-arrow-callback prefer-exponentiation-operator prefer-object-spread prefer-template unicode-bom yoda",
      ],
      ["import", "newline-after-import"],
      [
        "jest",
        "consistent-test-it no-alias-methods no-deprecated-functions no-test-prefixes no-unneeded-async-expect-function padding-around-after-all-blocks padding-around-test-blocks prefer-called-with prefer-comparison-matcher prefer-expect-resolves prefer-importing-jest-globals prefer-lowercase-title prefer-mock-return-shorthand prefer-to-be prefer-to-contain prefer-to-have-been-called prefer-to-have-been-called-times prefer-to-have-length prefer-todo",
      ],
      ["jsx_a11y", "aria-unsupported-elements no-aria-hidden-on-focusable no-redundant-roles scope"],
      ["node", "no-exports-assign"],
      ["oxc", "no-const-enum"],
      ["promise", "no-new-statics"],
      ["react", "jsx-boolean-value jsx-curly-brace-presence jsx-fragments jsx-props-no-spread-multi self-closing-comp"],
      [
        "typescript",
        "array-type ban-tslint-comment consistent-generic-constructors no-duplicate-type-constituents no-extra-non-null-assertion no-import-type-side-effects no-unnecessary-template-expression no-unnecessary-type-arguments no-unnecessary-type-assertion no-useless-empty-export no-wrapper-object-types prefer-includes prefer-namespace-keyword prefer-nullish-coalescing prefer-reduce-type-parameter prefer-return-this-type prefer-ts-expect-error",
      ],
      [
        "unicorn",
        "catch-error-name consistent-assert consistent-date-clone consistent-existence-index-check consistent-template-literal-escape empty-brace-spaces escape-case explicit-timer-delay no-console-spaces no-hex-escape no-instanceof-array no-length-as-slice-end no-negated-condition no-unnecessary-array-splice-count no-unnecessary-slice-end no-useless-promise-resolve-reject no-useless-undefined no-zero-fractions number-literal-case numeric-separators-style prefer-bigint-literals prefer-classlist-toggle prefer-date-now prefer-dom-node-append prefer-import-meta-properties prefer-keyboard-event-key prefer-negative-index prefer-node-protocol prefer-optional-catch-binding prefer-prototype-methods prefer-regexp-test prefer-set-size prefer-single-call prefer-string-raw prefer-string-replace-all prefer-string-starts-ends-with prefer-string-trim-start-end prefer-type-error require-module-specifiers require-number-to-fixed-digits-argument switch-case-braces text-encoding-identifier-case throw-new-error",
      ],
      [
        "vitest",
        "consistent-test-it consistent-vitest-vi no-alias-methods no-importing-vitest-globals no-test-prefixes no-unneeded-async-expect-function padding-around-after-all-blocks padding-around-test-blocks prefer-called-once prefer-called-times prefer-called-with prefer-comparison-matcher prefer-describe-function-title prefer-expect-resolves prefer-expect-type-of prefer-import-in-mock prefer-importing-vitest-globals prefer-lowercase-title prefer-mock-return-shorthand prefer-strict-boolean-matchers prefer-to-be prefer-to-be-object prefer-to-contain prefer-to-have-been-called-times prefer-to-have-length prefer-todo",
      ],
    ],
  ],
  [
    "fixable_safe_fix_or_suggestion",
    [
      ["import", "no-empty-named-blocks"],
      ["typescript", "no-confusing-void-expression no-meaningless-void-operator no-restricted-types return-await"],
      ["unicorn", "no-typeof-undefined no-useless-iterator-to-array prefer-array-flat-map relative-url-style"],
    ],
  ],
  [
    "fixable_suggestion",
    [
      [
        "eslint",
        "no-case-declarations no-debugger no-empty no-empty-function no-empty-static-block no-iterator no-misleading-character-class no-nonoctal-decimal-escape no-useless-constructor no-void",
      ],
      ["jest", "no-focused-tests prefer-equality-matcher prefer-expect-assertions prefer-spy-on prefer-strict-equal valid-expect"],
      ["jsx_a11y", "interactive-supports-focus no-access-key no-autofocus"],
      ["nextjs", "no-typos"],
      ["oxc", "approx-constant bad-bitwise-operator branches-sharing-code double-comparisons misrefactored-assign-op missing-throw"],
      ["react", "forward-ref-uses-ref jsx-no-useless-fragment no-unescaped-entities no-unknown-property"],
      [
        "typescript",
        "await-thenable no-array-delete no-confusing-non-null-assertion no-floating-promises no-inferrable-types no-misused-spread no-non-null-asserted-nullish-coalescing no-non-null-asserted-optional-chain no-unnecessary-parameter-property-assignment no-unnecessary-type-constraint no-unnecessary-type-conversion no-unnecessary-type-parameters no-unsafe-enum-comparison non-nullable-type-assertion-style prefer-enum-initializers prefer-find require-await use-unknown-in-catch-callback-variable",
      ],
      [
        "unicorn",
        "consistent-empty-array-spread no-array-reverse no-array-sort no-await-in-promise-methods no-negation-in-equality-check no-new-buffer no-unnecessary-array-flat-depth no-useless-collection-argument no-useless-error-capture-stack-trace no-useless-switch-case prefer-array-some prefer-default-parameters prefer-export-from prefer-global-this prefer-includes prefer-logical-operator-over-ternary prefer-math-min-max prefer-math-trunc prefer-modern-dom-apis prefer-number-coercion prefer-reflect-apply prefer-response-static-json prefer-structured-clone require-module-attributes require-post-message-target-origin",
      ],
      [
        "vitest",
        "hoisted-apis-on-top no-focused-tests no-import-node-test prefer-equality-matcher prefer-expect-assertions prefer-spy-on prefer-strict-equal prefer-to-be-falsy prefer-to-be-truthy valid-expect",
      ],
    ],
  ],
  [
    "pending",
    [
      [
        "eslint",
        "array-callback-return func-style grouped-accessor-pairs logical-assignment-operators new-cap no-duplicate-imports no-extra-bind no-fallthrough no-lonely-if no-magic-numbers no-object-constructor no-promise-executor-return no-proto no-prototype-builtins no-unused-private-class-members no-useless-concat no-useless-return prefer-named-capture-group prefer-regex-literals require-unicode-regexp",
      ],
      ["import", "first no-absolute-path no-namespace"],
      ["jest", "no-done-callback"],
      ["nextjs", "no-img-element"],
      ["node", "exports-style"],
      ["promise", "no-nesting no-return-wrap prefer-catch"],
      ["react", "hook-use-state iframe-missing-sandbox jsx-filename-extension jsx-no-script-url"],
      [
        "typescript",
        "method-signature-style no-empty-interface no-non-null-assertion no-require-imports no-unnecessary-boolean-literal-compare no-unnecessary-condition prefer-for-of strict-boolean-expressions",
      ],
      [
        "unicorn",
        "consistent-function-scoping custom-error-definition new-for-builtins no-anonymous-default-export no-array-callback-reference no-array-for-each no-array-method-this-argument no-array-reduce no-immediate-mutation no-lonely-if no-process-exit no-unreadable-array-destructuring no-useless-length-check prefer-add-event-listener prefer-array-find prefer-array-index-of prefer-blob-reading-methods prefer-dom-node-remove prefer-modern-math-apis prefer-module prefer-native-coercion-functions prefer-object-from-entries prefer-ternary prefer-top-level-await switch-case-break-position",
      ],
    ],
  ],
];
