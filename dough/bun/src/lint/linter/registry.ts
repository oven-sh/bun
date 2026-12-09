"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, orderOfTextAndBytes, stripPrefix, stripPrefixBytes, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { orderOfTexts } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, only, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import {
  editDistance_U8CopiedIterU8,
  immutableLastIndexOfChar,
  indexOfCharUsize,
  split,
  splitOnceChar,
} from "../../bun-core/string/immutable.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { strCmpOrd, u8AndStrCmpOrd2 } from "../../common/answers.ts";
import type { Language } from "../languages.ts";
import { oxlintCategory } from "./config/rc.ts";
import { DEPRECATED, FORMATTING } from "./deprecated-data.ts";
import { writeJson } from "./message.ts";
import { needsResolver } from "./resolved.ts";
import { ThrownU8s } from "../records.ts";
import {
  type Meta,
  PLUGIN_ALL,
  Plugin,
  pluginFollows,
  pluginFromOxlintPrefix,
  pluginFromPrefix,
  pluginHasNoRules,
  pluginIsNativeUnderEslint,
  pluginPackage as lintRulePluginPackage,
  pluginPrefix,
  pluginSpellings,
} from "../rule.ts";
import type { RuleEntry } from "../runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { newOnce } from "../../model/core/util.ts";
import { type Json, JsonKind } from "../../sema/json.ts";

const REPLACEDBY_TYPESCRIPT_ESLINT: Bytes = letters(
  '"replacedBy":["@typescript-eslint/no-empty-object-type"],"info":{"deprecatedSince":"8.0.0","replacedBy":[{"rule":{"name":"@typescript-eslint/no-empty-object-type","url":"https://typescript-eslint.io/rules/no-empty-object-type"}}],"url":"https://github.com/typescript-eslint/typescript-eslint/pull/8977"}\n"replacedBy":["no-loop-func"],"info":{"deprecatedSince":"8.64.0","replacedBy":[{"rule":{"name":"no-loop-func","url":"https://eslint.org/docs/latest/rules/no-loop-func"}}],"url":"https://github.com/typescript-eslint/typescript-eslint/issues/12496"}\n"replacedBy":["no-loss-of-precision"],"info":{"deprecatedSince":"8.0.0","replacedBy":[{"rule":{"name":"no-loss-of-precision","url":"https://eslint.org/docs/latest/rules/no-loss-of-precision"}}],"url":"https://github.com/typescript-eslint/typescript-eslint/pull/8832"}\n"replacedBy":["no-restricted-imports"],"info":{"deprecatedSince":"8.64.0","replacedBy":[{"rule":{"name":"no-restricted-imports","url":"https://eslint.org/docs/latest/rules/no-restricted-imports"}}],"url":"https://github.com/typescript-eslint/typescript-eslint/pull/12527"}\n"replacedBy":["@typescript-eslint/consistent-type-definitions"],"info":{"deprecatedSince":"6.0.0","replacedBy":[{"rule":{"name":"@typescript-eslint/consistent-type-definitions","url":"https://typescript-eslint.io/rules/consistent-type-definitions"}}],"url":"https://github.com/typescript-eslint/typescript-eslint/pull/6229"}\n"replacedBy":["@typescript-eslint/no-require-imports"],"info":{"deprecatedSince":"8.0.0","replacedBy":[{"rule":{"name":"@typescript-eslint/no-require-imports","url":"https://typescript-eslint.io/rules/no-require-imports"}}],"url":"https://github.com/typescript-eslint/typescript-eslint/pull/8334"}\n"replacedBy":["@typescript-eslint/ban-ts-comment"],"info":{"deprecatedSince":"7.11.0","replacedBy":[{"rule":{"name":"@typescript-eslint/ban-ts-comment","url":"https://typescript-eslint.io/rules/ban-ts-comment"}}],"url":"https://github.com/typescript-eslint/typescript-eslint/pull/9081"}\n"replacedBy":["perfectionist/perfectionist/sort-intersection-types","perfectionist/perfectionist/sort-union-types"],"info":{"deprecatedSince":"7.13.0","replacedBy":[{"plugin":{"name":"eslint-plugin-perfectionist","url":"https://perfectionist.dev"},"rule":{"name":"perfectionist/sort-intersection-types","url":"https://perfectionist.dev/rules/sort-intersection-types"}},{"plugin":{"name":"eslint-plugin-perfectionist","url":"https://perfectionist.dev"},"rule":{"name":"perfectionist/sort-union-types","url":"https://perfectionist.dev/rules/sort-union-types"}}],"url":"https://github.com/typescript-eslint/typescript-eslint/pull/9253"}\n"replacedBy":[],"info":{"deprecatedSince":"8.33.0","message":"This is an old rule that is no longer recommended for use."}\n"replacedBy":["@stylistic/array-bracket-newline"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"array-bracket-newline","url":"https://eslint.style/rules/array-bracket-newline"}}]}\n"replacedBy":["@stylistic/array-bracket-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"array-bracket-spacing","url":"https://eslint.style/rules/array-bracket-spacing"}}]}\n"replacedBy":["@stylistic/array-element-newline"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"array-element-newline","url":"https://eslint.style/rules/array-element-newline"}}]}\n"replacedBy":["@stylistic/arrow-parens"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"arrow-parens","url":"https://eslint.style/rules/arrow-parens"}}]}\n"replacedBy":["@stylistic/arrow-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"arrow-spacing","url":"https://eslint.style/rules/arrow-spacing"}}]}\n"replacedBy":["@stylistic/block-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"block-spacing","url":"https://eslint.style/rules/block-spacing"}}]}\n"replacedBy":["@stylistic/brace-style"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"brace-style","url":"https://eslint.style/rules/brace-style"}}]}\n"replacedBy":["n/callback-return"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"callback-return","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/callback-return.md"}}]}\n"replacedBy":["@stylistic/comma-dangle"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"comma-dangle","url":"https://eslint.style/rules/comma-dangle"}}]}\n"replacedBy":["@stylistic/comma-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"comma-spacing","url":"https://eslint.style/rules/comma-spacing"}}]}\n"replacedBy":["@stylistic/comma-style"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"comma-style","url":"https://eslint.style/rules/comma-style"}}]}\n"replacedBy":["@stylistic/computed-property-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"computed-property-spacing","url":"https://eslint.style/rules/computed-property-spacing"}}]}\n"replacedBy":["@stylistic/dot-location"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"dot-location","url":"https://eslint.style/rules/dot-location"}}]}\n"replacedBy":["@stylistic/eol-last"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"eol-last","url":"https://eslint.style/rules/eol-last"}}]}\n"replacedBy":["@stylistic/function-call-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"function-call-spacing","url":"https://eslint.style/rules/function-call-spacing"}}]}\n"replacedBy":["@stylistic/function-call-argument-newline"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"function-call-argument-newline","url":"https://eslint.style/rules/function-call-argument-newline"}}]}\n"replacedBy":["@stylistic/function-paren-newline"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"function-paren-newline","url":"https://eslint.style/rules/function-paren-newline"}}]}\n"replacedBy":["@stylistic/generator-star-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"generator-star-spacing","url":"https://eslint.style/rules/generator-star-spacing"}}]}\n"replacedBy":["n/global-require"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"global-require","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/global-require.md"}}]}\n"replacedBy":["n/handle-callback-err"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"handle-callback-err","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/handle-callback-err.md"}}]}\n"replacedBy":["id-denylist"],"info":{"message":"The rule was renamed.","url":"https://eslint.org/blog/2020/07/eslint-v7.5.0-released/#deprecating-id-blacklist","deprecatedSince":"7.5.0","availableUntil":"11.0.0","replacedBy":[{"rule":{"name":"id-denylist","url":"https://eslint.org/docs/rules/id-denylist"}}]}\n"replacedBy":["@stylistic/implicit-arrow-linebreak"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"implicit-arrow-linebreak","url":"https://eslint.style/rules/implicit-arrow-linebreak"}}]}\n"replacedBy":[]\n"replacedBy":["@stylistic/indent"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"indent","url":"https://eslint.style/rules/indent"}}]}\n"replacedBy":["@stylistic/indent"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"4.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"indent","url":"https://eslint.style/rules/indent"}}]}\n"replacedBy":["@stylistic/jsx-quotes"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"jsx-quotes","url":"https://eslint.style/rules/jsx-quotes"}}]}\n"replacedBy":["@stylistic/key-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"key-spacing","url":"https://eslint.style/rules/key-spacing"}}]}\n"replacedBy":["@stylistic/keyword-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"keyword-spacing","url":"https://eslint.style/rules/keyword-spacing"}}]}\n"replacedBy":["@stylistic/line-comment-position"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"9.3.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"line-comment-position","url":"https://eslint.style/rules/line-comment-position"}}]}\n"replacedBy":["@stylistic/linebreak-style"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"linebreak-style","url":"https://eslint.style/rules/linebreak-style"}}]}\n"replacedBy":["@stylistic/lines-around-comment"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"lines-around-comment","url":"https://eslint.style/rules/lines-around-comment"}}]}\n"replacedBy":["@stylistic/padding-line-between-statements"],"info":{"message":"The rule was replaced with a more general rule.","url":"https://eslint.org/blog/2017/06/eslint-v4.0.0-released/","deprecatedSince":"4.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"The new rule moved to a plugin.","url":"https://eslint.org/docs/latest/rules/padding-line-between-statements#examples","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"padding-line-between-statements","url":"https://eslint.style/rules/padding-line-between-statements"}}]}\n"replacedBy":["@stylistic/lines-between-class-members"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"lines-between-class-members","url":"https://eslint.style/rules/lines-between-class-members"}}]}\n"replacedBy":["@stylistic/max-len"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"max-len","url":"https://eslint.style/rules/max-len"}}]}\n"replacedBy":["@stylistic/max-statements-per-line"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"max-statements-per-line","url":"https://eslint.style/rules/max-statements-per-line"}}]}\n"replacedBy":["@stylistic/multiline-comment-style"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"9.3.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"multiline-comment-style","url":"https://eslint.style/rules/multiline-comment-style"}}]}\n"replacedBy":["@stylistic/multiline-ternary"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"multiline-ternary","url":"https://eslint.style/rules/multiline-ternary"}}]}\n"replacedBy":[],"info":{"deprecatedSince":"4.2.0","message":"This rule was based on an invalid assumption.","url":"https://github.com/mysticatea/eslint-plugin-node/issues/69"}\n"replacedBy":["n/hashbang"],"info":{"deprecatedSince":"17.0.0","message":"This rule was deprecated in eslint-plugin-n v17.0.0. Please use \'n/hashbang\'","url":"https://github.com/eslint-community/eslint-plugin-n/issues/196","replacedBy":[{"rule":{"name":"n/hashbang","url":"https://github.com/eslint-community/eslint-plugin-n/blob/HEAD/docs/rules/hashbang.md"}}]}\n"replacedBy":["@stylistic/new-parens"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"new-parens","url":"https://eslint.style/rules/new-parens"}}]}\n"replacedBy":["@stylistic/padding-line-between-statements"],"info":{"message":"The rule was replaced with a more general rule.","url":"https://eslint.org/blog/2017/06/eslint-v4.0.0-released/","deprecatedSince":"4.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"The new rule moved to a plugin.","url":"https://eslint.org/docs/latest/rules/padding-line-between-statements#examples","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"padding-line-between-statements","url":"https://eslint.style/rules/padding-line-between-statements"}}]}\n"replacedBy":["@stylistic/padding-line-between-statements"],"info":{"message":"The rule was replaced with a more general rule.","url":"https://eslint.org/blog/2017/06/eslint-v4.0.0-released/","deprecatedSince":"4.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"The new rule moved to a plugin.","url":"https://eslint.org/docs/latest/rules/padding-line-between-statements#examples","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"padding-line-between-statements","url":"https://eslint.style/rules/padding-line-between-statements"}}]}\n"replacedBy":["@stylistic/newline-per-chained-call"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"newline-per-chained-call","url":"https://eslint.style/rules/newline-per-chained-call"}}]}\n"replacedBy":["n/no-deprecated-api"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"no-deprecated-api","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/no-deprecated-api.md"}}]}\n"replacedBy":["no-shadow"],"info":{"message":"This rule was renamed.","url":"https://eslint.org/blog/2018/07/eslint-v5.1.0-released/","deprecatedSince":"5.1.0","availableUntil":"11.0.0","replacedBy":[{"rule":{"name":"no-shadow","url":"https://eslint.org/docs/rules/no-shadow"}}]}\n"replacedBy":["@stylistic/no-confusing-arrow"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-confusing-arrow","url":"https://eslint.style/rules/no-confusing-arrow"}}]}\n"replacedBy":["@stylistic/no-extra-parens"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-extra-parens","url":"https://eslint.style/rules/no-extra-parens"}}]}\n"replacedBy":["@stylistic/no-extra-semi"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-extra-semi","url":"https://eslint.style/rules/no-extra-semi"}}]}\n"replacedBy":["@stylistic/no-floating-decimal"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-floating-decimal","url":"https://eslint.style/rules/no-floating-decimal"}}]}\n"replacedBy":["@stylistic/no-mixed-operators"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-mixed-operators","url":"https://eslint.style/rules/no-mixed-operators"}}]}\n"replacedBy":["n/no-mixed-requires"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"no-mixed-requires","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/no-mixed-requires.md"}}]}\n"replacedBy":["@stylistic/no-mixed-spaces-and-tabs"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-mixed-spaces-and-tabs","url":"https://eslint.style/rules/no-mixed-spaces-and-tabs"}}]}\n"replacedBy":["@stylistic/no-multi-spaces"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-multi-spaces","url":"https://eslint.style/rules/no-multi-spaces"}}]}\n"replacedBy":["@stylistic/no-multiple-empty-lines"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-multiple-empty-lines","url":"https://eslint.style/rules/no-multiple-empty-lines"}}]}\n"replacedBy":["no-global-assign"],"info":{"message":"Renamed rule.","url":"https://eslint.org/blog/2016/08/eslint-v3.3.0-released/#deprecated-rules","deprecatedSince":"3.3.0","availableUntil":"11.0.0","replacedBy":[{"rule":{"name":"no-global-assign","url":"https://eslint.org/docs/rules/no-global-assign"}}]}\n"replacedBy":["no-unsafe-negation"],"info":{"message":"Renamed rule.","url":"https://eslint.org/blog/2016/08/eslint-v3.3.0-released/#deprecated-rules","deprecatedSince":"3.3.0","availableUntil":"11.0.0","replacedBy":[{"rule":{"name":"no-unsafe-negation","url":"https://eslint.org/docs/rules/no-unsafe-negation"}}]}\n"replacedBy":["no-object-constructor"],"info":{"message":"The new rule flags more situations where object literal syntax can be used, and it does not report a problem when the `Object` constructor is invoked with an argument.","url":"https://eslint.org/blog/2023/09/eslint-v8.50.0-released/","deprecatedSince":"8.50.0","availableUntil":"11.0.0","replacedBy":[{"rule":{"name":"no-object-constructor","url":"https://eslint.org/docs/rules/no-object-constructor"}}]}\n"replacedBy":["n/no-new-require"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"no-new-require","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/no-new-require.md"}}]}\n"replacedBy":["no-new-native-nonconstructor"],"info":{"message":"The rule was replaced with a more general rule.","url":"https://eslint.org/docs/latest/use/migrate-to-9.0.0#eslint-recommended","deprecatedSince":"9.0.0","availableUntil":"11.0.0","replacedBy":[{"rule":{"name":"no-new-native-nonconstructor","url":"https://eslint.org/docs/latest/rules/no-new-native-nonconstructor"}}]}\n"replacedBy":["n/no-path-concat"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"no-path-concat","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/no-path-concat.md"}}]}\n"replacedBy":["n/no-process-env"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"no-process-env","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/no-process-env.md"}}]}\n"replacedBy":["n/no-process-exit"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"no-process-exit","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/no-process-exit.md"}}]}\n"replacedBy":["n/no-restricted-require"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"no-restricted-require","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/no-restricted-require.md"}}]}\n"replacedBy":[],"info":{"message":"The original assumption of the rule no longer holds true because of engine optimization.","deprecatedSince":"8.46.0","availableUntil":null,"replacedBy":[]}\n"replacedBy":["@stylistic/function-call-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2016/08/eslint-v3.3.0-released/#deprecated-rules","deprecatedSince":"3.3.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"function-call-spacing","url":"https://eslint.style/rules/function-call-spacing"}}]}\n"replacedBy":["n/no-sync"],"info":{"message":"Node.js rules were moved out of ESLint core.","url":"https://eslint.org/docs/latest/use/migrating-to-7.0.0#deprecate-node-rules","deprecatedSince":"7.0.0","availableUntil":"11.0.0","replacedBy":[{"message":"eslint-plugin-n now maintains deprecated Node.js-related rules.","plugin":{"name":"eslint-plugin-n","url":"https://github.com/eslint-community/eslint-plugin-n"},"rule":{"name":"no-sync","url":"https://github.com/eslint-community/eslint-plugin-n/tree/master/docs/rules/no-sync.md"}}]}\n"replacedBy":["@stylistic/no-tabs"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-tabs","url":"https://eslint.style/rules/no-tabs"}}]}\n"replacedBy":["@stylistic/no-trailing-spaces"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-trailing-spaces","url":"https://eslint.style/rules/no-trailing-spaces"}}]}\n"replacedBy":["@stylistic/no-whitespace-before-property"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"no-whitespace-before-property","url":"https://eslint.style/rules/no-whitespace-before-property"}}]}\n"replacedBy":["@stylistic/nonblock-statement-body-position"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"nonblock-statement-body-position","url":"https://eslint.style/rules/nonblock-statement-body-position"}}]}\n"replacedBy":["@stylistic/object-curly-newline"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"object-curly-newline","url":"https://eslint.style/rules/object-curly-newline"}}]}\n"replacedBy":["@stylistic/object-curly-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"object-curly-spacing","url":"https://eslint.style/rules/object-curly-spacing"}}]}\n"replacedBy":["@stylistic/object-property-newline"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"object-property-newline","url":"https://eslint.style/rules/object-property-newline"}}]}\n"replacedBy":["@stylistic/one-var-declaration-per-line"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"one-var-declaration-per-line","url":"https://eslint.style/rules/one-var-declaration-per-line"}}]}\n"replacedBy":["@stylistic/operator-linebreak"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"operator-linebreak","url":"https://eslint.style/rules/operator-linebreak"}}]}\n"replacedBy":["@stylistic/padded-blocks"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"padded-blocks","url":"https://eslint.style/rules/padded-blocks"}}]}\n"replacedBy":["@stylistic/padding-line-between-statements"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"padding-line-between-statements","url":"https://eslint.style/rules/padding-line-between-statements"}}]}\n"replacedBy":[],"info":{"message":"The original intention of this rule was misguided.","deprecatedSince":"3.9.0","availableUntil":null,"replacedBy":[]}\n"replacedBy":["@stylistic/quote-props"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"quote-props","url":"https://eslint.style/rules/quote-props"}}]}\n"replacedBy":["@stylistic/quotes"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"quotes","url":"https://eslint.style/rules/quotes"}}]}\n"replacedBy":[]\n"replacedBy":["sort-default-props"]\n"replacedBy":["jsx-tag-spacing"]\n"replacedBy":["@stylistic/rest-spread-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"rest-spread-spacing","url":"https://eslint.style/rules/rest-spread-spacing"}}]}\n"replacedBy":["@stylistic/semi"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"semi","url":"https://eslint.style/rules/semi"}}]}\n"replacedBy":["@stylistic/semi-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"semi-spacing","url":"https://eslint.style/rules/semi-spacing"}}]}\n"replacedBy":["@stylistic/semi-style"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"semi-style","url":"https://eslint.style/rules/semi-style"}}]}\n"replacedBy":["@stylistic/space-before-blocks"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"space-before-blocks","url":"https://eslint.style/rules/space-before-blocks"}}]}\n"replacedBy":["@stylistic/space-before-function-paren"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"space-before-function-paren","url":"https://eslint.style/rules/space-before-function-paren"}}]}\n"replacedBy":["@stylistic/space-in-parens"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"space-in-parens","url":"https://eslint.style/rules/space-in-parens"}}]}\n"replacedBy":["@stylistic/space-infix-ops"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"space-infix-ops","url":"https://eslint.style/rules/space-infix-ops"}}]}\n"replacedBy":["@stylistic/space-unary-ops"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"space-unary-ops","url":"https://eslint.style/rules/space-unary-ops"}}]}\n"replacedBy":["@stylistic/spaced-comment"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"spaced-comment","url":"https://eslint.style/rules/spaced-comment"}}]}\n"replacedBy":["@stylistic/switch-colon-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"switch-colon-spacing","url":"https://eslint.style/rules/switch-colon-spacing"}}]}\n"replacedBy":["@stylistic/template-curly-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"template-curly-spacing","url":"https://eslint.style/rules/template-curly-spacing"}}]}\n"replacedBy":["@stylistic/template-tag-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"template-tag-spacing","url":"https://eslint.style/rules/template-tag-spacing"}}]}\n"replacedBy":["@stylistic/wrap-iife"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"wrap-iife","url":"https://eslint.style/rules/wrap-iife"}}]}\n"replacedBy":["@stylistic/wrap-regex"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"wrap-regex","url":"https://eslint.style/rules/wrap-regex"}}]}\n"replacedBy":["@stylistic/yield-star-spacing"],"info":{"message":"Formatting rules are being moved out of ESLint core.","url":"https://eslint.org/blog/2023/10/deprecating-formatting-rules/","deprecatedSince":"8.53.0","availableUntil":"11.0.0","replacedBy":[{"message":"ESLint Stylistic now maintains deprecated stylistic core rules.","url":"https://eslint.style/guide/migration","plugin":{"name":"@stylistic/eslint-plugin","url":"https://eslint.style"},"rule":{"name":"yield-star-spacing","url":"https://eslint.style/rules/yield-star-spacing"}}]}\n',
);

const PREFIXES: [Bytes, Bytes] = [letters("eslint-plugin"), letters("oxlint-plugin")];
const NORMALIZE_PLUGIN_NAME_TABLE: Lasting<Bytes[]> = [PREFIXES[0], PREFIXES[1]];

export function cloneNativePlugins(nativePlugins: NativePlugins): NativePlugins {
  switch (nativePlugins.kind) {
    case NativePluginsKind.All:
      return { kind: NativePluginsKind.All };
    case NativePluginsKind.None:
      return { kind: NativePluginsKind.None };
    case NativePluginsKind.Only:
      return { kind: NativePluginsKind.Only, value: pinned(vecOf(nativePlugins.value.all().map(x => kept(x)))) };
  }
}

/** Every rule that can be configured. */
export class Registry implements Value {
  constructor(
    /** Sorted by plugin and name. */
    readonly rules: Inline<Pinned<Vec<RuleEntry>>>,
    /**
     * typescript-eslint's rules, each keyed by the core rule it extends, or by its own name if it extends none. Sorted
     * by key, and keys are unique.
     */
    readonly extensions: Inline<Pinned<Vec<[string, RuleEntry]>>>,
    public nativePlugins: NativePlugins,
    public languages: Lasting<Language[]>,
  ) {}

  moved(): Registry {
    return new Registry(this.rules.moved(), this.extensions.moved(), this.nativePlugins, this.languages);
  }

  /** `lists` holds the `RULES` of each crate that defines rules. */
  static new(lists: Lasting<Lasting<RuleEntry[]>[]>): Registry {
    const rules = pinned(new Vec<RuleEntry>());
    for (const part of lists) {
      for (const item of part) rules.push(item);
    }
    sortSliceByKey(rules.all(), (it: RuleEntry): [u8, string] => [it.meta.plugin, it.meta.name], u8AndStrCmpOrd2);
    // `usedDeprecatedRules` is built from the table, so every deprecated rule needs an entry there.
    const ruleEntrys = rules.all();
    const extensions = pinned(new Vec<[string, RuleEntry]>());
    for (const ruleEntry of ruleEntrys) {
      if (ruleEntry.meta.plugin !== Plugin.TypeScript) continue;
      extensions.push([coreRuleOf(ruleEntry.meta), ruleEntry]);
    }
    sortSliceByKey(extensions.all(), it => it[0], strCmpOrd);
    extensions.dedup((x, y) => x[0] === y[0]);
    return new Registry(rules.moved(), extensions.moved(), { kind: NativePluginsKind.All }, /* languages */ []);
  }

  /** `languages` are the languages the registered rules apply to. */
  withLanguages(this: Pinned<Registry>, languages: Lasting<Language[]>): Registry {
    "use inline";
    this.languages = languages;
    return this.moved();
  }

  /** The language that `plugin` exports as `name`. */
  language(this: Pinned<Registry>, plugin: Plugin, name: Bytes): Language | null {
    return this.languages.find(item => item.plugin() === plugin && item.names().some(x => isText(name, x))) ?? null;
  }

  withNativePlugins(this: Pinned<Registry>, which: NativePlugins): Registry {
    "use inline";
    this.nativePlugins = which;
    return this.moved();
  }

  /**
   * True if the built-in rules may replace the plugin an ESLint config registers as `prefix`, even though the config
   * loads the package. Core rules don't come from a package, so they're always built in.
   */
  replacesPlugin(this: Pinned<Registry>, prefix: Bytes): boolean {
    if (prefix.length === 0 || (prefix.length === 1 && prefix[0] === ch("@"))) return true;
    const nativePlugins = this.nativePlugins;
    let holds: boolean;
    switch (nativePlugins.kind) {
      case NativePluginsKind.All:
        holds = true;
        break;
      case NativePluginsKind.None:
        holds = false;
        break;
      case NativePluginsKind.Only:
        holds = nativePlugins.value.all().some(x => isSame(x, prefix));
        break;
    }
    return holds;
  }

  /** JSON: `{ prefix: [package or null, ..names] }`, the rules for which an ESLint config never needs the package's. */
  rulesThatReplacePackages(this: Pinned<Registry>): Buf {
    const all = pinned(new Vec<[Pinned<Buf>, Json]>());
    for (const plugin of PLUGIN_ALL) {
      const prefix = bytesNear(pluginPrefix(plugin));
      if (!pluginIsNativeUnderEslint(prefix) || !this.replacesPlugin(prefix)) continue;
      const ruleEntrys = this.rules.all();
      const pluginPackage = lintRulePluginPackage(plugin);
      const package_: Json = pluginPackage !== null ? { kind: JsonKind.String, value: Buf.ofText(pluginPackage) } : { kind: JsonKind.Null };
      const entry = pinned(new Vec<Json>());
      for (const item of [package_] as const) entry.push(item);
      for (const ruleEntry of ruleEntrys) {
        if (ruleEntry.meta.plugin !== plugin) continue;
        const it = this.getPreferring(plugin, bytesNear(ruleEntry.meta.name), false);
        if (!(it !== null && !it.meta.handsBack && !needsResolver(it.meta))) continue;
        entry.push({ kind: JsonKind.String, value: Buf.ofText(ruleEntry.meta.name) });
      }
      all.push([Buf.of(prefix), { kind: JsonKind.Array, value: entry }]);
    }
    const json = pinned(new Buf());
    writeJson(json, { kind: JsonKind.Object, value: all });
    return json.moved();
  }

  all(this: Pinned<Registry>): Lasting<RuleEntry[]> {
    return this.rules.all();
  }

  get(this: Pinned<Registry>, plugin: Plugin, name: Bytes): RuleEntry | null {
    const at = searchBy(this.rules.all(), it => orderOf(it.meta.plugin, plugin) || orderOfTextAndBytes(it.meta.name, name));
    const result = at instanceof ThrownUsize ? null : at;
    if (result === null) return null;
    return this.rules.room[result];
  }

  /**
   * If `id` is an extra instance of a rule under a name the config picked (`no-restricted-syntax/<name>`), returns
   * that rule.
   */
  baseOf(this: Pinned<Registry>, id: Bytes): RuleEntry | null {
    const [prefix, name] = parseRuleId(id);
    if (isText(prefix, "no-restricted-syntax") && name.length !== 0) return this.get(Plugin.Eslint, prefix);
    return null;
  }

  /** A rule's index in `Registry.all`. */
  indexOf(this: Pinned<Registry>, entry: RuleEntry): usize | null {
    return this.indexOfMeta(entry.meta);
  }

  indexOfMeta(this: Pinned<Registry>, meta: Pinned<Meta>): usize | null {
    const { plugin: key, name: key2 } = meta;
    const result = searchBy(this.rules.all(), it => orderOf(it.meta.plugin, key) || orderOfTexts(it.meta.name, key2));
    return !(result instanceof ThrownUsize) ? result : null;
  }

  /**
   * Like `Registry.get`, with two differences. With `prefersTypescript` (set for an oxlint config), an ESLint
   * rule that typescript-eslint extends and that understands TypeScript in oxlint resolves to the extension. Without
   * it, rules that only oxlint has aren't found.
   */
  getPreferring(this: Pinned<Registry>, plugin: Plugin, name: Bytes, prefersTypescript: boolean): RuleEntry | null {
    if (
      prefersTypescript &&
      plugin === Plugin.Eslint &&
      (isEslintRuleAdaptedToTypescript(name) ||
        isSame(name, ONLY_IN_TYPESCRIPT_IN_OXLINT[0]) ||
        isSame(name, ONLY_IN_TYPESCRIPT_IN_OXLINT[1]))
    ) {
      const extension = this.get(Plugin.TypeScript, name);
      if (extension !== null && extension.meta.extendsBaseRule !== null) return extension;
    }
    // oxlint merges `react-hooks` into `react`.
    const found = this.get(plugin, name) ?? (plugin === Plugin.React && prefersTypescript ? this.get(Plugin.ReactHooks, name) : null);
    return found !== null && (prefersTypescript || !found.meta.followsOxlint) ? found : null;
  }

  /** Like `Registry.find`, but looks the rule up with `Registry.getPreferring`. */
  findPreferring(this: Pinned<Registry>, id: Bytes, prefersTypescript: boolean): RuleEntry | null {
    const [prefix, name] = parseRuleId(id);
    const plugin = prefersTypescript ? pluginFromOxlintPrefix(prefix) : pluginFromPrefix(prefix);
    if (plugin === null) return null;
    return this.getPreferring(plugin, name, prefersTypescript);
  }

  /**
   * Looks up `id` when there's no ESLint or oxlint config. Finds every built-in rule under every
   * [spelling](Plugin::spellings) of its plugin. If an ESLint plugin and oxlint both have the rule, the plugin's
   * version wins.
   */
  findByAnyName(this: Pinned<Registry>, id: Bytes): RuleEntry | null {
    const [prefix, name] = parseRuleId(id);
    let best: RuleEntry | null = null;
    let top: boolean | null = null;
    for (const item of PLUGIN_ALL) {
      if (!pluginSpellings(item).some(x => isText(prefix, x))) continue;
      const ruleEntry = this.get(item, name);
      if (ruleEntry === null) continue;
      const key = ruleEntry.meta.followsOxlint;
      if (top === null || bitOf(key) - bitOf(top) < 0) {
        best = ruleEntry;
        top = key;
      }
    }
    return best;
  }

  /**
   * If `meta` is a core rule with a typescript-eslint version, or that version, returns both (core rule first).
   * Without an ESLint or oxlint config they act as one rule. The core rule runs on JavaScript and the other on
   * TypeScript.
   */
  pairOf(this: Pinned<Registry>, meta: Pinned<Meta>): [RuleEntry, RuleEntry] | null {
    const plugin = meta.plugin;
    let extension: RuleEntry | null;
    if (plugin === Plugin.TypeScript) {
      extension = this.get(Plugin.TypeScript, bytesNear(meta.name));
    } else if (plugin === Plugin.Eslint) {
      const at = searchBy(this.extensions.all(), x => orderOfTexts(x[0], meta.name));
      const result = at instanceof ThrownUsize ? null : at;
      const ruleEntry = result !== null ? (result < this.extensions.length ? this.extensions.room[result] : null) : null;
      extension = ruleEntry !== null ? ruleEntry[1] : null;
    } else {
      extension = null;
    }
    if (extension === null) return null;
    const base = this.get(Plugin.Eslint, bytesNear(coreRuleOf(extension.meta)));
    if (base === null) return null;
    return [base, extension];
  }

  /**
   * Returns the names of `meta`'s rule. If `Registry.findByAnyName` prefers another version of the rule,
   * returns that version's names.
   */
  namesOf(this: Pinned<Registry>, meta: Pinned<Meta>): Names {
    const own = pinned(ruleId(pluginPrefix(meta.plugin), meta.name));
    const byAnyName = this.findByAnyName(own.bytes());
    const meta2 = byAnyName !== null ? byAnyName.meta : meta;
    let left = pluginSpellings(meta2.plugin);
    let found: Pinned<Buf> | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      found = ruleId(left2[0], meta2.name);
      break;
    }
    const id = found ?? own;
    const modes = new Modes(
      this.findByAnyName(id.bytes()) !== null,
      this.findPreferring(id.bytes(), false) !== null,
      this.findPreferring(id.bytes(), true) !== null,
    );
    const aliases = pinned(new Vec<Pinned<Buf>>());
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      aliases.push(ruleId(left2[0], meta2.name));
    }
    return new Names(id, aliases, modes);
  }

  /** Explains why `Registry.findByAnyName` didn't find `id`. */
  whyMissing(this: Pinned<Registry>, id: Bytes): Missing {
    const [prefix, name] = parseRuleId(id);
    const eslintId = isText(prefix, "eslint") ? name : id;
    if (formattingRule(eslintId) !== null || startsWithText(prefix, "@stylistic")) return { kind: MissingKind.Formatting };
    let plugin: Plugin | null = null;
    for (const item of PLUGIN_ALL) {
      if (!pluginSpellings(item).some(x => isText(prefix, x))) continue;
      if (pluginHasNoRules(item)) {
        plugin = item;
        break;
      }
    }
    if (plugin !== null) return { kind: MissingKind.PluginHasNoRules, value: plugin };
    // The rule name has to be close. Keep the user's plugin prefix if it's close to a real spelling. Otherwise, if
    // the name matches exactly or no prefix was typed, suggest the ID that reports print.
    const all = this.rules.all();
    let best: [usize, Pinned<Buf>] | null = null;
    let top: usize | null = null;
    for (const part of all) {
      const other = part.meta.name;
      const distance = editDistance_U8CopiedIterU8(name, bytesNear(other));
      const nameDistance = distance <= Math.trunc(Math.max(name.length, 3) / 3) ? distance : null;
      const spellings2 = pluginSpellings(part.meta.plugin);
      for (let item = 0; item < spellings2.length; item++) {
        const f = ([nth, it]: [usize, string]): [usize, Pinned<Buf>] | null => {
          const prefixDistance = prefix.length === 0 ? 0 : editDistance_U8CopiedIterU8(prefix, bytesNear(it));
          const prefixIsClose = prefix.length !== 0 && prefixDistance <= Math.trunc(Math.max(prefix.length, 3) / 3);
          const isCanonicalPrefix = nth === 0 && (nameDistance === 0 || prefix.length === 0);
          if (nameDistance === null) return null;
          return prefixIsClose || isCanonicalPrefix ? [nameDistance + prefixDistance, ruleId(it, other)] : null;
        };
        const buf = f([item, spellings2[item]]);
        if (buf === null) continue;
        const key = buf[0];
        if (top === null || orderOf(key, top) < 0) {
          best = buf;
          top = key;
        }
      }
    }
    return { kind: MissingKind.Unknown, value: best !== null ? best[1] : null };
  }

  /**
   * Looks up the rule a config or comment calls `id`: `no-debugger`, `@typescript-eslint/no-explicit-any`. Also
   * accepts oxlint's names for the same plugins: `eslint/no-debugger`, `typescript/no-explicit-any`,
   * `typescript-eslint/no-explicit-any`, `react/rules-of-hooks`, `node/no-unsupported-features/es-syntax`.
   */
  find(this: Pinned<Registry>, id: Bytes): RuleEntry | null {
    const [plugin, name] = parseRuleId(id);
    const prefix = pluginFromPrefix(plugin);
    if (prefix === null) return null;
    return this.get(prefix, name);
  }
}

function coreRuleOf(extension: Pinned<Meta>): string {
  return extension.extendsBaseRule ?? extension.name;
}

/** Selects which of the plugins an ESLint config loads from a package are replaced by the built-in rules. */
export const enum NativePluginsKind {
  /** Every plugin that's built in. */
  All,
  None,
  /** Listed by the prefix configs use: `react-hooks`, `@typescript-eslint`. */
  Only,
}
export type NativePlugins =
  | { readonly kind: NativePluginsKind.All }
  | { readonly kind: NativePluginsKind.None }
  | { readonly kind: NativePluginsKind.Only; readonly value: Pinned<Vec<Bytes>> };

/**
 * Parses `true`, `false`, or a comma-separated list of names. Returns `Err` with the first name that isn't one of
 * `NativePlugins.names`.
 */
export function nativePluginsParse(text: Bytes): NativePlugins {
  if (isText(text, "true")) return { kind: NativePluginsKind.All };
  if (isText(text, "false")) return { kind: NativePluginsKind.None };
  const iterator = split(text, letters(","));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const name = trimAscii(next);
    if (name.length === 0) continue;
    let found: boolean = false;
    for (const item of PLUGIN_ALL) {
      if (pluginFollows(item) === null) continue;
      if (isText(name, pluginPrefix(item))) {
        found = true;
        break;
      }
    }
    if (!found) throw new ThrownU8s(name);
    all.push(kept(name));
  }
  return { kind: NativePluginsKind.Only, value: all };
}

/** The kinds of config a built-in rule is available with. */
class Modes implements Value {
  constructor(
    /** No ESLint or oxlint config. */
    readonly native: boolean,
    readonly eslint: boolean,
    readonly oxlint: boolean,
  ) {}
}

/** Returned by `Registry.namesOf`. */
class Names implements Value {
  constructor(
    /** The ID that reports print, except in oxlint's output formats. */
    readonly id: Pinned<Buf>,
    /** Other names that work in bunfig.toml and in comments when there's no ESLint or oxlint config. */
    readonly aliases: Pinned<Vec<Pinned<Buf>>>,
    readonly modes: Modes,
  ) {}
}

/** Returned by `Registry.whyMissing`. */
export const enum MissingKind {
  /** A formatting rule. `bun fmt` handles those. */
  Formatting,
  /** The plugin is known, but [none of its rules are built in](Plugin::has_no_rules). */
  PluginHasNoRules,
  /** No such rule. Holds the closest rule name, if any is close enough. */
  Unknown,
}
export type Missing =
  | { readonly kind: MissingKind.Formatting }
  | { readonly kind: MissingKind.PluginHasNoRules; readonly value: Plugin }
  | { readonly kind: MissingKind.Unknown; readonly value: Pinned<Buf> | null };

function ruleId(prefix: string, name: string): Buf {
  "use inline";
  if (prefix === "") return Buf.ofText(name);
  return Buf.ofText([prefix, "/", name].join(""));
}

/** ESLint's `conf/replacements.json`: removed rules and their replacements. */
const REPLACEMENTS: Lasting<[string, string][]> = [
  ["generator-star", "generator-star-spacing"],
  ["global-strict", "strict"],
  ["no-arrow-condition", "no-confusing-arrow, no-constant-condition"],
  ["no-comma-dangle", "comma-dangle"],
  ["no-empty-class", "no-empty-character-class"],
  ["no-empty-label", "no-labels"],
  ["no-extra-strict", "strict"],
  ["no-reserved-keys", "quote-props"],
  ["no-space-before-semi", "semi-spacing"],
  ["no-wrap-func", "no-extra-parens"],
  ["space-after-function-name", "space-before-function-paren"],
  ["space-after-keywords", "keyword-spacing"],
  ["space-before-function-parentheses", "space-before-function-paren"],
  ["space-before-keywords", "keyword-spacing"],
  ["space-in-brackets", "object-curly-spacing, array-bracket-spacing, computed-property-spacing"],
  ["space-return-throw-case", "keyword-spacing"],
  ["space-unary-word-ops", "space-unary-ops"],
  ["spaced-line-comment", "spaced-comment"],
];

/**
 * oxlint's `TYPESCRIPT_COMPATIBLE_ESLINT_RULES`: the ESLint rules that understand TypeScript in oxlint. They exist
 * only in its `eslint` plugin, and `typescript/no-unused-vars` is an alias for `no-unused-vars` whether or not the
 * `typescript` plugin is on. Sorted.
 */
const TYPESCRIPT_COMPATIBLE_ESLINT_RULES: Lasting<Bytes[]> = [
  letters("class-methods-use-this"),
  letters("default-param-last"),
  letters("init-declarations"),
  letters("max-params"),
  letters("no-array-constructor"),
  letters("no-dupe-class-members"),
  letters("no-empty-function"),
  letters("no-invalid-this"),
  letters("no-loop-func"),
  letters("no-loss-of-precision"),
  letters("no-magic-numbers"),
  letters("no-redeclare"),
  letters("no-restricted-imports"),
  letters("no-shadow"),
  letters("no-unused-expressions"),
  letters("no-unused-vars"),
  letters("no-use-before-define"),
  letters("no-useless-constructor"),
];

/** Rules that typescript-eslint extends and that oxlint has only in its `typescript` plugin. */
const ONLY_IN_TYPESCRIPT_IN_OXLINT: [Bytes, Bytes] = [letters("consistent-return"), letters("dot-notation")];

/** oxlint's plugins under its own names, in the order it searches them for a rule written without a plugin prefix. */
const OXLINT_PLUGINS: Lasting<[Plugin, Bytes][]> = [
  [Plugin.Eslint, letters("eslint")],
  [Plugin.Import, letters("import")],
  [Plugin.Jest, letters("jest")],
  [Plugin.JsxA11y, letters("jsx-a11y")],
  [Plugin.Nextjs, letters("nextjs")],
  [Plugin.Node, letters("node")],
  [Plugin.Oxc, letters("oxc")],
  [Plugin.Promise, letters("promise")],
  [Plugin.React, letters("react")],
  [Plugin.ReactPerf, letters("react-perf")],
  [Plugin.TypeScript, letters("typescript")],
  [Plugin.Unicorn, letters("unicorn")],
  [Plugin.Vitest, letters("vitest")],
];

/** oxlint's `isEslintRuleAdaptedToTypescript`. */
function isEslintRuleAdaptedToTypescript(name: Bytes): boolean {
  "use inline";
  return !(searchBy(TYPESCRIPT_COMPATIBLE_ESLINT_RULES, x => orderOfBytes(x, name)) instanceof ThrownUsize);
}

/**
 * oxlint's `normalizePluginName`. Used on a JavaScript plugin's name and on the plugin prefix of a rule name:
 * `eslint-plugin-a` and `oxlint-plugin-a` become `a`, `@b/eslint-plugin` becomes `@b`, `@b/eslint-plugin-a` becomes
 * `@b/a`.
 */
export function normalizePluginName(name: Bytes): Cow<Bytes, Pinned<Buf>> {
  const parts = splitOnceChar(name, ch("/"));
  if (parts === null) {
    let left = NORMALIZE_PLUGIN_NAME_TABLE;
    let found: Bytes | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const f = (it: Bytes): Bytes | null => {
        const rest = stripPrefixBytes(name, it);
        if (rest === null) return null;
        return stripPrefix(rest, "-");
      };
      const f2 = f(left2[0]);
      if (f2 === null) continue;
      found = f2;
      break;
    }
    return { kind: CowKind.Borrowed, value: found ?? name };
  }
  const [scope, rest] = parts;
  for (const prefix of [PREFIXES[0], PREFIXES[1]] as const) {
    const prefixBytes = stripPrefixBytes(rest, prefix);
    if (prefixBytes !== null && prefixBytes.length === 0) return { kind: CowKind.Borrowed, value: scope };
    if (prefixBytes !== null && prefixBytes.length >= 1 && prefixBytes[0] === ch("-")) {
      const rest = cut(prefixBytes, 1);
      return { kind: CowKind.Owned, value: pinned(concat(scope, letters("/"), rest)) };
    }
  }
  return { kind: CowKind.Borrowed, value: name };
}

/**
 * Maps any alias of a built-in oxlint plugin to its canonical name, like oxlint's `LintPlugins::tryFrom`. Any other
 * name belongs to a JavaScript plugin and is returned as `normalizePluginName` normalizes it.
 */
export function canonicalOxlintPlugin(name: Bytes): Cow<Bytes, Pinned<Buf>> {
  const owned = normalizePluginName(name);
  if (owned.kind !== CowKind.Borrowed) return owned;
  const ownedName = owned.value;
  // `unalias_plugin_name`
  return {
    kind: CowKind.Borrowed,
    value:
      isText(ownedName, "react-hooks") || isText(ownedName, "react_hooks")
        ? letters("react")
        : isText(ownedName, "typescript-eslint") || isText(ownedName, "typescript_eslint") || isText(ownedName, "@typescript-eslint")
          ? letters("typescript")
          : isText(ownedName, "deepscan")
            ? letters("oxc")
            : isText(ownedName, "import-x")
              ? letters("import")
              : isText(ownedName, "jsx_a11y") || isText(ownedName, "jsx-a11y-x") || isText(ownedName, "jsx_a11y-x")
                ? letters("jsx-a11y")
                : isText(ownedName, "react_perf")
                  ? letters("react-perf")
                  : isText(ownedName, "@next/next") || isText(ownedName, "@next")
                    ? letters("nextjs")
                    : ownedName,
  };
}

/**
 * Builds the key for rule `name` in `plugin`, which must be a name returned by `canonicalOxlintPlugin`. `eslint`
 * rules get no prefix.
 */
function oxlintKey(plugin: Bytes, name: Bytes): Buf {
  "use inline";
  if (isText(plugin, "eslint")) return Buf.of(name);
  return concat(plugin, letters("/"), name);
}

/** True if oxlint has a rule `name` in `plugin`. */
function isInOxlint(plugin: Plugin, name: Bytes): boolean {
  "use inline";
  return isUtf8(name) && oxlintCategory(plugin, latin1(name)) !== null;
}

/** True if oxlint has a rule whose `oxlintRuleKey` is `key`. */
export function isOxlintRuleKey(key: Bytes): boolean {
  const other = parseRuleId(key);
  let prefix: Bytes;
  let name: Bytes;
  if (other[0].length === 0) {
    const otherName = other[1];
    prefix = letters("eslint");
    name = otherName;
  } else {
    prefix = other[0];
    name = other[1];
  }
  return OXLINT_PLUGINS.some(x => isSame(x[1], prefix) && isInOxlint(x[0], name));
}

/**
 * The canonical key for the rule an `.oxlintrc.json` calls `id`. Mirrors oxlint's `parse_rule_key` and
 * `transform_rule_and_plugin_name`. Every alias of a rule maps to the same key, so the last setting wins across
 * aliases: `no-unused-vars`, `eslint/no-unused-vars`, `typescript/no-unused-vars` and
 * `@typescript-eslint/no-unused-vars`; `no-explicit-any` and `typescript/no-explicit-any`;
 * `react-hooks/rules-of-hooks`, `react/rules-of-hooks` and `rules-of-hooks`.
 */
export function oxlintRuleKey(id: Bytes): Buf {
  const [prefix, name] = parseRuleId(id);
  let plugin: Cow<Bytes, Pinned<Buf>>;
  if (prefix.length === 0) {
    let found: [Plugin, Bytes] | null = null;
    for (const item of OXLINT_PLUGINS) {
      if (isInOxlint(item[0], name)) {
        found = item;
        break;
      }
    }
    plugin = { kind: CowKind.Borrowed, value: found !== null ? found[1] : letters("eslint") };
  } else {
    plugin = canonicalOxlintPlugin(prefix);
  }
  const plugin2 = cowDeref_U8s(plugin);
  if (isText(plugin2, "typescript") && isEslintRuleAdaptedToTypescript(name)) return Buf.of(name);
  return oxlintKey(plugin2, name);
}

/**
 * The plugin and the rule that an `.oxlintrc.json` writes as `id`, like oxlint's `parse_rule_key`. oxlint merges a file
 * with the files it extends by this name, so two aliases of one rule stay two entries there.
 */
export function oxlintWrittenName(id: Bytes): [Pinned<Buf>, Bytes] {
  const ruleId = parseRuleId(id);
  const key = pinned(oxlintRuleKey(id));
  const [prefix, name] = ruleId;
  const keyPrefix = parseRuleId(key.bytes())[0];
  const plugin: Cow<Bytes, Pinned<Buf>> = prefix.length === 0 && keyPrefix.length === 0
    ? { kind: CowKind.Borrowed, value: letters("eslint") }
    : prefix.length === 0
      ? { kind: CowKind.Borrowed, value: keyPrefix }
      : canonicalOxlintPlugin(prefix);
  const plugin3 = cowDeref_U8s(plugin);
  const plugin2 = isText(plugin3, "jsx-a11y") ? letters("jsx_a11y") : isText(plugin3, "react-perf") ? letters("react_perf") : plugin3;
  return [Buf.of(plugin2), name];
}

/**
 * The `oxlintRuleKey`s that oxlint's `-A`, `-W` and `-D` select for `name`. Without a plugin prefix, that's every
 * rule with that name. With a prefix, it's only the rule oxlint has in that plugin. Aliases don't work here, so
 * `typescript/no-unused-vars` and `eslint/no-explicit-any` select nothing.
 */
export function oxlintFilterKeys(name: Bytes): Vec<Pinned<Buf>> {
  const slash = indexOfCharUsize(name, ch("/"));
  let prefix: Bytes;
  let rule: Bytes;
  if (slash !== null) {
    prefix = cut(name, 0, slash);
    rule = cut(name, slash + 1);
  } else {
    prefix = NOTHING;
    rule = name;
  }
  if (prefix.length !== 0) {
    const key = pinned(oxlintKey(cowDeref_U8s(canonicalOxlintPlugin(prefix)), rule));
    const buffer = pinned(oxlintRuleKey(key.bytes()));
    if (isSame(buffer.bytes(), key.bytes())) return vecOf<Pinned<Buf>>([key]);
    return new Vec<Pinned<Buf>>();
  }
  const keys = pinned(new Vec<Pinned<Buf>>());
  for (const item of OXLINT_PLUGINS) {
    if (!isInOxlint(item[0], rule)) continue;
    keys.push(oxlintKey(item[1], rule));
  }
  if (keys.length === 0) return vecOf<Pinned<Buf>>([Buf.of(rule)]);
  return keys.moved();
}

/** oxlint's category for the rule whose `oxlintRuleKey` is `key`. */
export function oxlintCategoryOfKey(key: Bytes): string | null {
  const [prefix, name] = parseRuleId(key);
  const plugin = pluginFromOxlintPrefix(prefix);
  if (plugin === null) return null;
  if (!isUtf8(name)) return null;
  return oxlintCategory(plugin, latin1(name));
}

/** ESLint's `parseRuleId`. Returns the plugin name (empty for a core rule) and the rule's name within that plugin. */
export function parseRuleId(id: Bytes): [Bytes, Bytes] {
  const slash = id.length > 0 && id[0] === ch("@") ? immutableLastIndexOfChar(id, ch("/")) : indexOfCharUsize(id, ch("/"));
  if (slash !== null) return [cut(id, 0, slash), cut(id, slash + 1)];
  return [NOTHING, id];
}

function findDeprecated(all: Lasting<[string, u16][]>, id: Bytes): [string, u16] | null {
  const at = searchBy(all, it => orderOfTextAndBytes(it[0], id));
  const result = at instanceof ThrownUsize ? null : at;
  if (result === null) return null;
  return result < all.length ? all[result] : null;
}

/** ESLint's deprecation info for the built-in rule `id`, if it's deprecated. */
export function deprecatedRule(id: Bytes): [string, u16] | null {
  return findDeprecated(DEPRECATED, id);
}

/**
 * The deprecated formatting rule that ESLint calls `id`. None of these are implemented because `bun fmt` does their
 * job, but an ESLint config that mentions one is still valid.
 */
export function formattingRule(id: Bytes): [string, u16] | null {
  return findDeprecated(FORMATTING, id);
}

/**
 * The JSON that follows `ruleId` in ESLint's `DeprecatedRuleInfo` for `rule`. Only `usedDeprecatedRules` in the JSON
 * output needs it, so release builds embed the text compressed and decompress it here on first use.
 */
export function deprecatedInfo(rule: [string, u16]): Bytes {
  makeOnce(LINES, 0, () => {
    const iterator = split(REPLACEDBY_TYPESCRIPT_ESLINT, letters("\n"));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
    return all;
  });
  const lines = LINES[0]!;
  const at = rule[1];
  return at < lines.length ? lines.room[at] : NOTHING;
}

const LINES: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(newOnce<Pinned<Vec<Bytes>>>());

/** The replacements for a rule ESLint removed, separated by `, `. */
export function replacementOf(id: Bytes): string | null {
  let found: [string, string] | null = null;
  for (const item of REPLACEMENTS) {
    if (isText(id, item[0])) {
      found = item;
      break;
    }
  }
  return found !== null ? found[1] : null;
}

/** ESLint's `createMissingRuleMessage`. */
export function missingRuleMessage(id: Bytes): Buf {
  const out = pinned(new Buf(id.length + 40));
  let found: [string, string] | null = null;
  for (const item of REPLACEMENTS) {
    if (isText(id, item[0])) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const replacements = found[1];
    out.addShort(0x2720656c7552n, 6);
    out.add(id);
    out.addText("' was removed and replaced by: ");
    out.addText(replacements);
  } else {
    out.addText("Definition for rule '");
    out.add(id);
    out.addText("' was not found.");
  }
  return out.moved();
}
