"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, endsWithText, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, holdsFor } from "../../../rust/core.ts";
import { type Aim, Ptr, ToPlace, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { parseI64 } from "../../../rust/rare.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, i64, latin1, letters } from "dough";
import { parseDecimal } from "../../bun-core/fmt.ts";
import { contains, containsAny, split } from "../../bun-core/string/immutable.ts";
import { Help as ClapHelp, Names, ParamHelp, Values, paramSlicesConcat_107 } from "../../clap/index.ts";
import { usizeTryFromTryFrom, usizeTryFromWide } from "../../common/answers.ts";
import { ThrownUsageError } from "../../common/records.ts";
import { Severity } from "../context.ts";
import { ArgumentKind, Group, Help as DriverArgsHelp, error, error_Unit, parse } from "./args.ts";
import type { BunfigPlugin, BunfigRule } from "./bunfig.ts";
import { Flavor, isCategory, pluginShorthand } from "./configs.ts";
import type { Options as CliOptions } from "./fmt/cli.ts";
import { namedPipesLoad } from "./fs.ts";
import { type Only, cloneOnly, onlySet } from "./git.ts";
import { parseObject, parseRules } from "../linter/levn.ts";
import { type NativePlugins, NativePluginsKind, cloneNativePlugins, nativePluginsParse, parseRuleId } from "../linter/registry.ts";
import { severityOf } from "../linter/resolved.ts";
import { dirname, fromNative, isAbsolute, joinNormalized, resolve } from "../paths.ts";
import { ThrownU8s } from "../records.ts";
import { PLUGIN_ALL, Plugin, pluginFollows, pluginPrefix, pluginSpellings } from "../rule.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsStr, jsonClone, jsonEq } from "../../sema/json.ts";
import { exists } from "../../sys/index.ts";

const BYTES_B_PRETTY_R_D_DEFAULT_R_20: Bytes = letters(
  "<b>pretty<r> <d>(default)<r>, <b>stylish<r>, <b>json<r>, <b>json-with-metadata<r>, <b>unix<r>, <b>github<r>, <b>agent<r>, <b>checkstyle<r>, <b>junit<r>, <b>gitlab<r>, <b>sarif<r>",
);

const APPLY_EVERY_FIX: Bytes = letters("Apply every fix and suggestion, even those that can change behavior");
const DEBUG_OPTION_FILES: Bytes = letters("debug option 'files' cannot be combined with other debug options");
const EXIT_WITH_WHEN: Bytes = letters("Exit with 0 when there are no arguments, instead of linting <b>.<r>");
const INVALID_VALUE_FOR: Bytes = letters("Invalid value for option 'max-warnings' - expected type Int, received value: ");

const BYTES_OF_THE_ESLINT_PLUGINS_A_CONFIG: Bytes = letters(
  "Of the ESLint plugins a config loads, run only these natively: <b>import,react-hooks<r> <d>(default: all)<r>",
);

const BYTES_OF_THE_ESLINT_PLUGINS_A_CONFIG_2: Bytes = letters(
  "Of the ESLint plugins a config loads, run only these natively: import,react-hooks (default: all)",
);

const BYTES_ONLY_APPLY_FIXES_FROM_RULES_OF: Bytes = letters(
  "Only apply fixes from rules of these types: <b>directive<r>, <b>problem<r>, <b>suggestion<r>, <b>layout<r>",
);

const BYTES_ONLY_APPLY_FIXES_FROM_RULES_OF_2: Bytes = letters(
  "Only apply fixes from rules of these types: directive, problem, suggestion, layout",
);

const BYTES_ONLY_LINT_FILES_THAT_DIFFER_FR: Bytes = letters(
  "Only lint files that differ from a branch or commit <d>(default: the default branch)<r>",
);

const BYTES_ONLY_LINT_FILES_THAT_DIFFER_FR_2: Bytes = letters(
  "Only lint files that differ from a branch or commit (default: the default branch)",
);

const BYTES_PRETTY_DEFAULT_STYLISH_JSO: Bytes = letters(
  "pretty (default), stylish, json, json-with-metadata, unix, github, agent, checkstyle, junit, gitlab, sarif",
);

const READ_IGNORE_PATTERNS: Bytes = letters("Read ignore patterns from this file instead of <b>.eslintignore<r>");

const BYTES_RECORD_THE_CURRENT_ERRORS_IN_3C: Bytes = letters(
  "Record the current errors in <b>eslint-suppressions.json<r> and stop reporting them",
);

const BYTES_RECORD_THE_CURRENT_ERRORS_IN_E: Bytes = letters(
  "Record the current errors in eslint-suppressions.json and stop reporting them",
);

const REPORT_UNUSED_ESLINT: Bytes = letters("Report unused <b>eslint-disable<r> comments as <b>off<r>, <b>warn<r> or <b>error<r>");

const BYTES_SET_A_RULE_OR_TURN_OFF_A_PLUG: Bytes = letters(
  "Set a rule, or turn off a plugin: <b>--rule 'eqeqeq: [error, smart]'<r>, <b>--rule 'unicorn/*: off'<r>",
);

const BYTES_SET_A_RULE_OR_TURN_OFF_A_PLUG_2: Bytes = letters(
  "Set a rule, or turn off a plugin: --rule 'eqeqeq: [error, smart]', --rule 'unicorn/*: off'",
);

const SET_PARSER_OPTIONS: Bytes = letters("Set parser options: <b>--parser-options projectService:true<r>");
const BYTES_SHOW_EVERY_PROBLEM_PRETTY_AND: Bytes = letters("Show every problem (pretty and agent group identical problems above 50)");

const BYTES_SHOW_EVERY_PROBLEM_D_B_PRET: Bytes = letters(
  "Show every problem <d>(<b>pretty<r><d> and <b>agent<r><d> group identical problems above 50)<r>",
);

const SHOW_WHICH_RULES: Bytes = letters("Show which rules run natively and which packages you can remove");
const BYTES_USE_THE_B_ESLINT_R_OR_THE_B: Bytes = letters("Use the <b>eslint<r> or the <b>oxlint<r> config in a project that has both");
const BYTES_USE_THE_ESLINT_OR_THE_OXLINT_C: Bytes = letters("Use the eslint or the oxlint config in a project that has both");
const WARN_INSTEAD_OF: Bytes = letters("Warn instead of failing when the config has a rule or file that is not supported");

const HELP_FIX_ETC: Lasting<Bytes[]> = [
  letters("fix"),
  letters("staged"),
  letters("changed"),
  letters("rule"),
  letters("rules"),
  letters("explain"),
  letters("type-aware"),
  letters("quiet"),
  letters("max-warnings"),
  letters("init"),
  letters("doctor"),
  letters("no-script"),
];

const REBASE_RULE_PATHS_TABLE: Lasting<Bytes[]> = [letters("src"), letters("ignoreExports")];

const REBASE_RULE_PATHS_PACKAGE_DIR_ETC: Lasting<Bytes[]> = [
  letters("packageDir"),
  letters("devDependencies"),
  letters("optionalDependencies"),
  letters("peerDependencies"),
  letters("bundledDependencies"),
];

class ToConfigOfOptions extends Ptr<Pinned<Buf> | null> {
  constructor(private readonly it: Pinned<Options>) {
    super();
  }

  get(): Pinned<Buf> | null {
    return this.it.config;
  }

  set(x: Pinned<Buf> | null): void {
    this.it.config = x;
  }
}

class ToIgnorePathOfOptions extends Ptr<Pinned<Buf> | null> {
  constructor(private readonly it: Pinned<Options>) {
    super();
  }

  get(): Pinned<Buf> | null {
    return this.it.ignorePath;
  }

  set(x: Pinned<Buf> | null): void {
    this.it.ignorePath = x;
  }
}

class ToSuppressionsLocationOfOptions extends Ptr<Pinned<Buf> | null> {
  constructor(private readonly it: Pinned<Options>) {
    super();
  }

  get(): Pinned<Buf> | null {
    return this.it.suppressionsLocation;
  }

  set(x: Pinned<Buf> | null): void {
    this.it.suppressionsLocation = x;
  }
}

class ToTsconfigOfOptions extends Ptr<Pinned<Buf> | null> {
  constructor(private readonly it: Pinned<Options>) {
    super();
  }

  get(): Pinned<Buf> | null {
    return this.it.tsconfig;
  }

  set(x: Pinned<Buf> | null): void {
    this.it.tsconfig = x;
  }
}

const RULES: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Use this config file instead of looking for one"),
        letters("Use this config file instead of looking for one"),
        letters("path"),
      ),
      new Names(99, letters("config"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Do not look for a config file"), letters("Do not look for a config file"), NOTHING),
      new Names(null, letters("no-config-lookup"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_SET_A_RULE_OR_TURN_OFF_A_PLUG, BYTES_SET_A_RULE_OR_TURN_OFF_A_PLUG_2, letters("rule")),
      new Names(null, letters("rule"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("List the built-in rules"), letters("List the built-in rules"), NOTHING),
      new Names(null, letters("rules"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Print the documentation of a rule"), letters("Print the documentation of a rule"), letters("rule")),
      new Names(null, letters("explain"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Add a <b>[lint]<r> section to <b>bunfig.toml<r>"), letters("Add a [lint] section to bunfig.toml"), NOTHING),
      new Names(null, letters("init"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Define global variables: <b>--global a,b:true<r>"),
        letters("Define global variables: --global a,b:true"),
        letters("name"),
      ),
      new Names(null, letters("global"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Ignore <b>eslint-disable<r> and other config comments"),
        letters("Ignore eslint-disable and other config comments"),
        NOTHING,
      ),
      new Names(null, letters("no-inline-config"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Report <b>eslint-disable<r> comments that disable nothing"),
        letters("Report eslint-disable comments that disable nothing"),
        NOTHING,
      ),
      new Names(null, letters("report-unused-disable-directives"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Print the config for a file and exit"), letters("Print the config for a file and exit"), letters("path")),
      new Names(null, letters("print-config"), []),
      Values.One,
    ),
  ),
  pinned(new ParamHelp(new ClapHelp(SHOW_WHICH_RULES, SHOW_WHICH_RULES, NOTHING), new Names(null, letters("doctor"), []), Values.None)),
  pinned(
    new ParamHelp(new ClapHelp(WARN_INSTEAD_OF, WARN_INSTEAD_OF, NOTHING), new Names(null, letters("allow-unsupported"), []), Values.None),
  ),
];

const FILES: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Only lint files that are staged in git"), letters("Only lint files that are staged in git"), NOTHING),
      new Names(null, letters("staged"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_ONLY_LINT_FILES_THAT_DIFFER_FR, BYTES_ONLY_LINT_FILES_THAT_DIFFER_FR_2, letters("ref")),
      new Names(null, letters("changed"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Skip files that match this pattern"), letters("Skip files that match this pattern"), letters("pattern")),
      new Names(null, letters("ignore-pattern"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(READ_IGNORE_PATTERNS, letters("Read ignore patterns from this file instead of .eslintignore"), letters("path")),
      new Names(null, letters("ignore-path"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Lint ignored files too"), letters("Lint ignored files too"), NOTHING),
      new Names(null, letters("no-ignore"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Also lint files with these extensions"), letters("Also lint files with these extensions"), letters("ext")),
      new Names(null, letters("ext"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Lint code from standard input"), letters("Lint code from standard input"), NOTHING),
      new Names(null, letters("stdin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("The file name to use for code from standard input"),
        letters("The file name to use for code from standard input"),
        letters("path"),
      ),
      new Names(null, letters("stdin-filename"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Print the files that would be linted and exit"),
        letters("Print the files that would be linted and exit"),
        NOTHING,
      ),
      new Names(null, letters("list-files"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Do not fail when an argument matches no file"),
        letters("Do not fail when an argument matches no file"),
        NOTHING,
      ),
      new Names(null, letters("no-error-on-unmatched-pattern"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Set the working directory"), letters("Set the working directory"), letters("path")),
      new Names(null, letters("cwd"), []),
      Values.One,
    ),
  ),
];

const OUTPUT: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_B_PRETTY_R_D_DEFAULT_R_20, BYTES_PRETTY_DEFAULT_STYLISH_JSO, letters("name")),
      new Names(102, letters("format"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_SHOW_EVERY_PROBLEM_D_B_PRET, BYTES_SHOW_EVERY_PROBLEM_PRETTY_AND, NOTHING),
      new Names(null, letters("all"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Write the report to a file"), letters("Write the report to a file"), letters("path")),
      new Names(111, letters("output-file"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Report errors only"), letters("Report errors only"), NOTHING),
      new Names(null, letters("quiet"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Exit with 1 if there are more warnings than this"),
        letters("Exit with 1 if there are more warnings than this"),
        letters("n"),
      ),
      new Names(null, letters("max-warnings"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Always use colors"), letters("Always use colors"), NOTHING),
      new Names(null, letters("color"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Never use colors"), letters("Never use colors"), NOTHING),
      new Names(null, letters("no-color"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Print how long each phase took"), letters("Print how long each phase took"), NOTHING),
      new Names(null, letters("timing"), []),
      Values.None,
    ),
  ),
];

const FIXING: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Fix problems and write the files"), letters("Fix problems and write the files"), NOTHING),
      new Names(null, letters("fix"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Fix without writing. The <b>json<r> format has the fixed code"),
        letters("Fix without writing. The json format has the fixed code"),
        NOTHING,
      ),
      new Names(null, letters("fix-dry-run"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_ONLY_APPLY_FIXES_FROM_RULES_OF, BYTES_ONLY_APPLY_FIXES_FROM_RULES_OF_2, letters("type")),
      new Names(null, letters("fix-type"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Apply suggestions"), letters("Apply suggestions"), NOTHING),
      new Names(null, letters("fix-suggestions"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(new ClapHelp(APPLY_EVERY_FIX, APPLY_EVERY_FIX, NOTHING), new Names(null, letters("fix-dangerously"), []), Values.None),
  ),
];

const TYPES: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Also run the rules that need types"), letters("Also run the rules that need types"), NOTHING),
      new Names(null, letters("type-aware"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Skip the rules that need types"), letters("Skip the rules that need types"), NOTHING),
      new Names(null, letters("no-type-aware"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Use this tsconfig.json instead of the nearest one"),
        letters("Use this tsconfig.json instead of the nearest one"),
        letters("path"),
      ),
      new Names(null, letters("tsconfig"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("With <b>--type-aware<r>, report type errors too"),
        letters("With --type-aware, report type errors too"),
        NOTHING,
      ),
      new Names(null, letters("type-check"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Also treat what the project's types declare as globals"),
        letters("Also treat what the project's types declare as globals"),
        NOTHING,
      ),
      new Names(null, letters("infer-globals"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Do not take globals from the project's types"),
        letters("Do not take globals from the project's types"),
        NOTHING,
      ),
      new Names(null, letters("no-infer-globals"), []),
      Values.None,
    ),
  ),
];

const OTHER: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Number of threads <d>(default: one per CPU core)<r>"),
        letters("Number of threads (default: one per CPU core)"),
        letters("n"),
      ),
      new Names(null, letters("threads"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Run the linter even if the project has a <b>lint<r> script"),
        letters("Run the linter even if the project has a lint script"),
        NOTHING,
      ),
      new Names(null, letters("no-script"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Print the version of Bun"), letters("Print the version of Bun"), NOTHING),
      new Names(118, letters("version"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Print the common flags. With <b>--all<r>, every flag"),
        letters("Print the common flags. With --all, every flag"),
        NOTHING,
      ),
      new Names(104, letters("help"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("The same as <b>--help --all<r>"), letters("The same as --help --all"), NOTHING),
      new Names(null, letters("help-all"), []),
      Values.None,
    ),
  ),
];

const ESLINT_COMPAT: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_USE_THE_B_ESLINT_R_OR_THE_B, BYTES_USE_THE_ESLINT_OR_THE_OXLINT_C, letters("tool")),
      new Names(null, letters("flavor"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("The same as <b>--tsconfig<r>"), letters("The same as --tsconfig"), letters("path")),
      new Names(112, letters("project"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(SET_PARSER_OPTIONS, letters("Set parser options: --parser-options projectService:true"), letters("options")),
      new Names(null, letters("parser-options"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Parse files with this package"), letters("Parse files with this package"), letters("name")),
      new Names(null, letters("parser"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Load ESLint plugins: paths or package names"),
        letters("Load ESLint plugins: paths or package names"),
        letters("name"),
      ),
      new Names(null, letters("plugin"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_OF_THE_ESLINT_PLUGINS_A_CONFIG, BYTES_OF_THE_ESLINT_PLUGINS_A_CONFIG_2, letters("plugins")),
      new Names(null, letters("native-plugin-rules"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Run plugin rules from the installed packages, in JavaScript"),
        letters("Run plugin rules from the installed packages, in JavaScript"),
        NOTHING,
      ),
      new Names(null, letters("no-native-plugin-rules"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(REPORT_UNUSED_ESLINT, letters("Report unused eslint-disable comments as off, warn or error"), letters("severity")),
      new Names(null, letters("report-unused-disable-directives-severity"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Report config comments that change nothing"),
        letters("Report config comments that change nothing"),
        letters("severity"),
      ),
      new Names(null, letters("report-unused-inline-configs"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Do not warn when an argument names an ignored file"),
        letters("Do not warn when an argument names an ignored file"),
        NOTHING,
      ),
      new Names(null, letters("no-warn-ignored"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_RECORD_THE_CURRENT_ERRORS_IN_3C, BYTES_RECORD_THE_CURRENT_ERRORS_IN_E, NOTHING),
      new Names(null, letters("suppress-all"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("The same, for the errors of one rule"), letters("The same, for the errors of one rule"), letters("rule")),
      new Names(null, letters("suppress-rule"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Use this file instead of <b>eslint-suppressions.json<r>"),
        letters("Use this file instead of eslint-suppressions.json"),
        letters("path"),
      ),
      new Names(null, letters("suppressions-location"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Remove recorded errors that no longer occur from that file"),
        letters("Remove recorded errors that no longer occur from that file"),
        NOTHING,
      ),
      new Names(null, letters("prune-suppressions"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Do not fail when that file has errors that no longer occur"),
        letters("Do not fail when that file has errors that no longer occur"),
        NOTHING,
      ),
      new Names(null, letters("pass-on-unpruned-suppressions"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(EXIT_WITH_WHEN, letters("Exit with 0 when there are no arguments, instead of linting ."), NOTHING),
      new Names(null, letters("pass-on-no-patterns"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Exit with 2 if a file cannot be parsed"), letters("Exit with 2 if a file cannot be parsed"), NOTHING),
      new Names(null, letters("exit-on-fatal-error"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("The same as <b>--threads<r>"), letters("The same as --threads"), letters("n")),
      new Names(null, letters("concurrency"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Print the versions of Bun, ESLint and TypeScript"),
        letters("Print the versions of Bun, ESLint and TypeScript"),
        NOTHING,
      ),
      new Names(null, letters("env-info"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(new ClapHelp(letters("No effect"), letters("No effect"), NOTHING), new Names(null, letters("stats"), []), Values.None),
  ),
  pinned(
    new ParamHelp(new ClapHelp(letters("No effect"), letters("No effect"), NOTHING), new Names(null, letters("debug"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("No effect"), letters("No effect"), letters("flag")),
      new Names(null, letters("flag"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("No effect. Every run lints every file"), letters("No effect. Every run lints every file"), NOTHING),
      new Names(null, letters("cache"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("No effect"), letters("No effect"), letters("path")),
      new Names(null, letters("cache-file"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("No effect"), letters("No effect"), letters("path")),
      new Names(null, letters("cache-location"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("No effect"), letters("No effect"), letters("strategy")),
      new Names(null, letters("cache-strategy"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Not supported"), letters("Not supported"), NOTHING),
      new Names(null, letters("inspect-config"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Not supported"), letters("Not supported"), NOTHING),
      new Names(null, letters("mcp"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("ESLint 8: do not look for <b>.eslintrc<r> files"),
        letters("ESLint 8: do not look for .eslintrc files"),
        NOTHING,
      ),
      new Names(null, letters("no-eslintrc"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("ESLint 8: turn on these environments"), letters("ESLint 8: turn on these environments"), letters("name")),
      new Names(null, letters("env"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("ESLint 8: load rules from these directories"),
        letters("ESLint 8: load rules from these directories"),
        letters("path"),
      ),
      new Names(null, letters("rulesdir"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("ESLint 8: look for plugins from this directory"),
        letters("ESLint 8: look for plugins from this directory"),
        letters("path"),
      ),
      new Names(null, letters("resolve-plugins-relative-to"), []),
      Values.One,
    ),
  ),
];

const OXLINT_COMPAT: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn off a rule or a category"), letters("Turn off a rule or a category"), letters("rule")),
      new Names(65, letters("allow"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Make a rule or a category a warning"), letters("Make a rule or a category a warning"), letters("rule")),
      new Names(87, letters("warn"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Make a rule or a category an error"), letters("Make a rule or a category an error"), letters("rule")),
      new Names(68, letters("deny"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Exit with 1 if there are warnings"), letters("Exit with 1 if there are warnings"), NOTHING),
      new Names(null, letters("deny-warnings"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Print no problems"), letters("Print no problems"), NOTHING),
      new Names(null, letters("silent"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Use the config file in the working directory for every file"),
        letters("Use the config file in the working directory for every file"),
        NOTHING,
      ),
      new Names(null, letters("disable-nested-config"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Not supported"), letters("Not supported"), NOTHING),
      new Names(null, letters("lsp"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>import<r> plugin"), letters("Turn on the import plugin"), NOTHING),
      new Names(null, letters("import-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>react<r> plugin"), letters("Turn on the react plugin"), NOTHING),
      new Names(null, letters("react-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>jsdoc<r> plugin"), letters("Turn on the jsdoc plugin"), NOTHING),
      new Names(null, letters("jsdoc-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>jest<r> plugin"), letters("Turn on the jest plugin"), NOTHING),
      new Names(null, letters("jest-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>vitest<r> plugin"), letters("Turn on the vitest plugin"), NOTHING),
      new Names(null, letters("vitest-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>jsx-a11y<r> plugin"), letters("Turn on the jsx-a11y plugin"), NOTHING),
      new Names(null, letters("jsx-a11y-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>nextjs<r> plugin"), letters("Turn on the nextjs plugin"), NOTHING),
      new Names(null, letters("nextjs-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>react-perf<r> plugin"), letters("Turn on the react-perf plugin"), NOTHING),
      new Names(null, letters("react-perf-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>promise<r> plugin"), letters("Turn on the promise plugin"), NOTHING),
      new Names(null, letters("promise-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>node<r> plugin"), letters("Turn on the node plugin"), NOTHING),
      new Names(null, letters("node-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn on the <b>vue<r> plugin"), letters("Turn on the vue plugin"), NOTHING),
      new Names(null, letters("vue-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn off the <b>unicorn<r> plugin"), letters("Turn off the unicorn plugin"), NOTHING),
      new Names(null, letters("disable-unicorn-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn off the <b>oxc<r> plugin"), letters("Turn off the oxc plugin"), NOTHING),
      new Names(null, letters("disable-oxc-plugin"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Turn off the <b>typescript<r> plugin"), letters("Turn off the typescript plugin"), NOTHING),
      new Names(null, letters("disable-typescript-plugin"), []),
      Values.None,
    ),
  ),
];

/** Flags that `--help` lists in their `--no-..` form. */
const OPPOSITES: Lasting<Pinned<ParamHelp>[]> = [
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("config-lookup"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("ignore"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("warn-ignored"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("inline-config"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("error-on-unmatched-pattern"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("eslintrc"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("script"), []), Values.None)),
];

const PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [
  RULES,
  FILES,
  OUTPUT,
  FIXING,
  TYPES,
  OTHER,
  ESLINT_COMPAT,
  OXLINT_COMPAT,
  OPPOSITES,
];

export const HELP: DriverArgsHelp = new DriverArgsHelp(
  [
    new Group("Rules", RULES),
    new Group("Files", FILES),
    new Group("Output", OUTPUT),
    new Group("Fixing", FIXING),
    new Group("Types", TYPES),
    new Group("Other", OTHER),
    new Group("Compatibility with ESLint", ESLINT_COMPAT),
    new Group("Compatibility with oxlint", OXLINT_COMPAT),
  ],
  HELP_FIX_ETC,
);

export const PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_107(PARTS);

/**
 * Flags only ESLint has. A flag never picks the tool. These lists only let a run reject flags that can't work with its
 * config.
 */
const ESLINT_ONLY: Lasting<Bytes[]> = [
  letters("config-lookup"),
  letters("rule"),
  letters("global"),
  letters("parser-options"),
  letters("ext"),
  letters("fix-dry-run"),
  letters("fix-type"),
  letters("warn-ignored"),
  letters("stdin"),
  letters("stdin-filename"),
  letters("output-file"),
  letters("color"),
  letters("inline-config"),
  letters("report-unused-inline-configs"),
  letters("pass-on-no-patterns"),
  letters("exit-on-fatal-error"),
  letters("concurrency"),
  letters("suppress-rule"),
  letters("suppressions-location"),
  letters("pass-on-unpruned-suppressions"),
  letters("stats"),
  letters("env-info"),
  letters("parser"),
  letters("cache"),
  letters("cache-file"),
  letters("cache-location"),
  letters("cache-strategy"),
  letters("flag"),
  letters("debug"),
  letters("inspect-config"),
  letters("mcp"),
  letters("eslintrc"),
  letters("env"),
  letters("rulesdir"),
  letters("resolve-plugins-relative-to"),
];

/**
 * Flags only oxlint has, besides `--import-plugin` and friends. Flags that `--help` lists as Bun's own don't belong
 * here.
 */
const OXLINT_ONLY: Lasting<Bytes[]> = [
  letters("allow"),
  letters("warn"),
  letters("deny"),
  letters("deny-warnings"),
  letters("silent"),
  letters("disable-nested-config"),
  letters("rules"),
  letters("lsp"),
];

/** The `ESLINT_ONLY` flags that can't be honored with an oxlint config. */
const UNSUPPORTED_WITH_OXLINT: [Bytes, Bytes, Bytes] = [letters("ext"), letters("parser"), letters("report-unused-inline-configs")];

/** Flags that ESLint 8 has and ESLint 9 doesn't. */
const ESLINT_8_ONLY: [Bytes, Bytes, Bytes, Bytes] = [
  letters("eslintrc"),
  letters("env"),
  letters("rulesdir"),
  letters("resolve-plugins-relative-to"),
];

/** A flag on the command line that only one of the two tools has. */
export class ToolSpecificFlag implements Value {
  constructor(
    readonly tool: Tool,
    readonly name: Bytes,
    readonly value: Pinned<Buf>,
    readonly isOn: boolean,
  ) {}

  clone(): ToolSpecificFlag {
    return new ToolSpecificFlag(this.tool, this.name, this.value.clone(), this.isOn);
  }

  /** True if the flag can't work in a run that uses a `flavor` config. */
  isUnsupportedWith(flavor: Flavor): boolean {
    const name2 = this.name;
    const isEslint8Only =
      isSame(name2, ESLINT_8_ONLY[0]) ||
      isSame(name2, ESLINT_8_ONLY[1]) ||
      isSame(name2, ESLINT_8_ONLY[2]) ||
      isSame(name2, ESLINT_8_ONLY[3]);
    // `--eslintrc`, the opposite of `--no-eslintrc`, is a no-op.
    const tool = this.tool;
    if (isText(this.name, "eslintrc") && this.isOn) return false;
    if (tool === Tool.Eslint && flavor === Flavor.Oxlint) {
      // Without a config file every built-in rule is available, so there are no plugins to turn on or off.
      if (isEslint8Only) return true;
      const name = this.name;
      return (
        isSame(name, UNSUPPORTED_WITH_OXLINT[0]) || isSame(name, UNSUPPORTED_WITH_OXLINT[1]) || isSame(name, UNSUPPORTED_WITH_OXLINT[2])
      );
    }
    if (tool === Tool.Eslint && flavor === Flavor.Eslint) return isEslint8Only;
    if (
      (tool === Tool.Eslint && (flavor === Flavor.EslintRc || flavor === Flavor.BuiltIn)) ||
      (tool === Tool.Oxlint && flavor === Flavor.Oxlint)
    )
      return false;
    if (tool === Tool.Oxlint && flavor === Flavor.BuiltIn) return endsWithText(this.name, "-plugin");
    const name = this.name;
    if (isText(name, "allow") || isText(name, "warn") || isText(name, "deny")) return isCategory(this.value.bytes());
    return endsWithText(name, "-plugin");
  }

  /** The flag as written, and the tool it belongs to. */
  spellingAndTool(): [Pinned<Buf>, Bytes] {
    const name = this.name;
    const flag = isText(name, "allow")
      ? pinned(Buf.ofText("-A"))
      : isText(name, "warn")
        ? pinned(Buf.ofText("-W"))
        : isText(name, "deny")
          ? pinned(Buf.ofText("-D"))
          : this.isOn
            ? pinned(concat(letters("--"), name))
            : pinned(concat(letters("--no-"), name));
    const space = this.value.length === 0 ? NOTHING : letters(" ");
    const tool = this.tool;
    let toolName: Bytes;
    switch (tool) {
      case Tool.Oxlint:
        toolName = letters("oxlint");
        break;
      default: {
        const name = this.name;
        if (
          isSame(name, ESLINT_8_ONLY[0]) ||
          isSame(name, ESLINT_8_ONLY[1]) ||
          isSame(name, ESLINT_8_ONLY[2]) ||
          isSame(name, ESLINT_8_ONLY[3])
        ) {
          toolName = letters("ESLint 8");
          break;
        }
        toolName = letters("ESLint");
        break;
      }
    }
    return [concat(flag.bytes(), space, this.value.bytes()), toolName];
  }
}

/** `--flavor` */
export const enum Tool {
  Eslint,
  Oxlint,
}

export const INVALID_FIX_TYPE: Bytes = bytesOf(
  'Invalid Options:\n- \'fixTypes\' must be an array of any of "directive", "problem", "suggestion", and "layout".',
);

/** ESLint's `fixTypes`. */
export const enum FixType {
  Directive,
  Problem,
  Suggestion,
  Layout,
}

/**
 * A wildcard like `"unicorn/*" = "off"`, which turns off every rule of a plugin. Wildcards are stored apart from
 * single rules because only native mode supports them: see `expandWildcards`.
 */
export class Wildcard implements Value {
  constructor(
    /** As written: `unicorn/*`. */
    readonly id: Pinned<Buf>,
    /** Byte offset of the key in bunfig.toml. `null` if it came from a flag. */
    readonly keyAt: usize | null,
  ) {}

  clone(): Wildcard {
    return new Wildcard(this.id.clone(), this.keyAt);
  }

  /** Returns `unicorn` for the ID `unicorn/*`, and `null` for the ID of a single rule. */
  static pluginOf(id: Bytes): Bytes | null {
    "use inline";
    const rest = stripSuffix(id, "/*");
    return rest !== null && rest.length !== 0 ? rest : null;
  }

  plugin(): Bytes {
    "use inline";
    return Wildcard.pluginOf(this.id.bytes()) ?? NOTHING;
  }

  /** The error for a wildcard that is set to `"warn"` or `"error"`. */
  static mustBeOff(id: Bytes): Buf {
    "use inline";
    return concat(letters('"'), id, letters('" can only be "off"\n  '), letters("To turn rules on, name them or use [lint.categories]"));
  }
}

/** One entry of `[[lint.overrides]]`. */
export class Override implements Value {
  constructor(
    /** Globs matched against the path relative to the working directory. A glob without a slash matches the file name. */
    readonly files: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly excluded: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly rules: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    /** bunfig.toml location of each entry in `rules`. */
    readonly ruleLocations: Inline<Pinned<Records<BunfigRule>>>,
    readonly wildcards: Inline<Pinned<Vec<Wildcard>>>,
    readonly globals: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    readonly settings: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
  ) {}

  moved(): Override {
    return new Override(
      this.files.moved(),
      this.excluded.moved(),
      this.rules.moved(),
      this.ruleLocations.moved(),
      this.wildcards.moved(),
      this.globals.moved(),
      this.settings.moved(),
    );
  }

  become(this: Pinned<Override>, other: Override): void {
    this.files.become(other.files);
    this.excluded.become(other.excluded);
    this.rules.become(other.rules);
    this.ruleLocations.become(other.ruleLocations);
    this.wildcards.become(other.wildcards);
    this.globals.become(other.globals);
    this.settings.become(other.settings);
  }

  clone(this: Pinned<Override>): Override {
    return new Override(
      vecOf(this.files.all().map(x => pinned(x.clone()))),
      vecOf(this.excluded.all().map(x => pinned(x.clone()))),
      vecOf(this.rules.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
      recordsOver(recordsMade(this.ruleLocations.length, i => pinned(this.ruleLocations.room[i].clone()))),
      vecOf(this.wildcards.all().map(x => x.clone())),
      vecOf(this.globals.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
      vecOf(this.settings.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
    );
  }

  static default(): Override {
    "use inline";
    return new Override(
      /* files */ new Vec<Pinned<Buf>>(),
      /* excluded */ new Vec<Pinned<Buf>>(),
      /* rules */ new Vec<[Pinned<Buf>, Json]>(),
      /* ruleLocations */ new Records<BunfigRule>(),
      /* wildcards */ new Vec<Wildcard>(),
      /* globals */ new Vec<[Pinned<Buf>, Json]>(),
      /* settings */ new Vec<[Pinned<Buf>, Json]>(),
    );
  }
}

/** The parsed command line. The fields are named after ESLint's `ParsedCLIOptions`. */
export class Options implements Value {
  constructor(
    /** ESLint's `_`: files, directories and patterns. */
    readonly patterns: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public config: Pinned<Buf> | null,
    public configLookup: boolean,
    public flavor: Tool | null,
    /** In command-line order. */
    readonly toolSpecificFlags: Inline<Pinned<Vec<ToolSpecificFlag>>>,
    public ext: Pinned<Vec<Pinned<Buf>>> | null,
    readonly global: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `[lint.globals]` from bunfig.toml. `--global` is applied after it. */
    readonly globals: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    public parser: Pinned<Buf> | null,
    readonly parserOptions: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    /** `[lint.settings]` from bunfig.toml. Same as `settings` in an ESLint or oxlint config. There's no flag for it. */
    readonly settings: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    readonly plugin: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** Details for the first entries of `plugin`, which came from `plugins` in `[lint]`. */
    readonly bunfigPlugins: Inline<Pinned<Vec<BunfigPlugin>>>,
    readonly rule: Inline<Pinned<Vec<[Pinned<Buf>, Json]>>>,
    /** bunfig.toml locations for the first entries of `rule`, which came from `[lint.rules]`. */
    readonly bunfigRules: Inline<Pinned<Records<BunfigRule>>>,
    /** The bunfig that was read, as written: `bunfig.toml`, or the path from `bun --config=<path> lint`. */
    readonly bunfig: Inline<Pinned<Buf>>,
    /** True if it has a `[lint]` section, which was read. */
    public hasBunfigSection: boolean,
    /** True if it was passed with `bun --config=<path>`. */
    public isBunfigFromFlag: boolean,
    /** True if `Options.config` came from bunfig.toml. */
    public configIsFromBunfig: boolean,
    /** True if `Options.suppressionsLocation` came from the flag. */
    public suppressionsLocationIsFromFlag: boolean,
    /** Wildcards from `[lint.rules]`, then from `--rule` and `-A`. */
    readonly wildcards: Inline<Pinned<Vec<Wildcard>>>,
    /** `[[lint.overrides]]` from bunfig.toml. There's no flag for it. */
    readonly overrides: Inline<Pinned<Records<Override>>>,
    /**
     * Only set if there are `overrides`, or if a flag has a wildcard. The command line's options on their own, because
     * its rules and globals apply after the overrides, and its wildcards after bunfig.toml's single rules.
     */
    public commandLineOptions: Pinned<Options> | null,
    public fix: boolean,
    public fixDryRun: boolean,
    public fixType: Pinned<Vec<FixType>> | null,
    public ignore: boolean,
    readonly ignorePattern: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** The number of leading entries that came from bunfig.toml. Those are relative to that file's directory. */
    public bunfigIgnorePatternCount: usize,
    /** `--staged`, `--changed` */
    public only: Only | null,
    public stdin: boolean,
    public stdinFilename: Pinned<Buf> | null,
    public quiet: boolean,
    /** `-1` means no limit. */
    public maxWarnings: i64,
    public outputFile: Pinned<Buf> | null,
    public format: Pinned<Buf> | null,
    public color: boolean | null,
    public inlineConfig: boolean,
    public reportUnusedDisableDirectives: boolean,
    public reportUnusedDisableDirectivesSeverity: Severity | null,
    public reportUnusedInlineConfigs: Severity | null,
    public errorOnUnmatchedPattern: boolean,
    public exitOnFatalError: boolean,
    public warnIgnored: boolean,
    public passOnNoPatterns: boolean,
    /** Empty if no file was given, which oxlint allows. */
    public printConfig: Pinned<Buf> | null,
    /** Report what a run would do with this config, without linting. */
    public doctor: boolean,
    public suppressAll: boolean,
    public suppressRule: Pinned<Vec<Pinned<Buf>>> | null,
    public suppressionsLocation: Pinned<Buf> | null,
    public pruneSuppressions: boolean,
    public passOnUnprunedSuppressions: boolean,
    public envInfo: boolean,
    public version: boolean,
    public help: boolean,
    /** ESLint flags that are accepted but have no effect, as written. */
    readonly ignoredFlags: Inline<Pinned<Vec<Bytes>>>,
    /** oxlint's `--fix-suggestions`: applies a problem's first suggestion like a fix. */
    public fixSuggestions: boolean,
    /** oxlint's `--fix-dangerously`. */
    public fixDangerously: boolean,
    /** True for `--fix` itself, not for another flag that sets `Options.fix`. */
    public fixSafely: boolean,
    /** oxlint's `--rules`: lists the rules without linting. */
    public rules: boolean,
    /** Print this rule's docs page, without linting. */
    public explain: Pinned<Buf> | null,
    /**
     * oxlint's `--import-plugin`, `--disable-oxc-plugin` and so on: each plugin's name as in `plugins`, and whether
     * it's on.
     */
    readonly plugins: Inline<Pinned<Vec<[Bytes, boolean]>>>,
    /** `--type-aware`, `--no-type-aware`. `null` means whatever the configuration says. */
    public typeAware: boolean | null,
    /** `--infer-globals`, `--no-infer-globals`. `null` means it's on only without a configuration file. */
    public inferGlobals: boolean | null,
    /**
     * `--infer-globals=fast`: uses `InferGlobals.ByOptions` when there's no configuration file. It's meant to become
     * the default there, once it's nearly free for a project where no name is reported.
     */
    public infersGlobalsByOptions: boolean,
    public tsconfig: Pinned<Buf> | null,
    /** `0` means one per core. */
    public threads: usize,
    public timing: boolean,
    /** Don't group identical problems. */
    public all: boolean,
    /** Print the files that would be linted, without linting. */
    public listFiles: boolean,
    /** Add `[lint]` to bunfig.toml. */
    public init: boolean,
    /** oxlint's `--type-check`: also report type errors. */
    public typeCheck: boolean,
    public cwd: Pinned<Buf> | null,
    /** oxlint's `-A`, `-W`, `-D`, in order: a rule or a category. */
    readonly filters: Inline<Pinned<Vec<[Severity, Pinned<Buf>]>>>,
    public denyWarnings: boolean,
    public silent: boolean,
    public ignorePath: Pinned<Buf> | null,
    /** bunfig.toml's `ignorePath` as written. oxlint treats it as a file name to look for in every directory. */
    public bunfigIgnoreFileName: Pinned<Buf> | null,
    /** Filled by `Options.loadPipes`. */
    readonly pipes: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    public disableNestedConfig: boolean,
    /** Unsupported things in the configuration are warnings instead of an error at the end. */
    public allowUnsupported: boolean,
    public nativePluginRules: NativePlugins,
    /** The defaults for `bun fmt`'s flags, for the rule `bun/format`. No flag sets them. */
    public bunFormatDefaults: Pinned<CliOptions> | null,
    /** False for ESLint 8's `--no-eslintrc`. True means `.eslintrc` files are looked up. */
    public eslintrc: boolean,
    /** ESLint 8's `--env`. */
    readonly env: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** ESLint 8's `--rulesdir`. */
    readonly rulesdir: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** ESLint 8's `--resolve-plugins-relative-to`. */
    public resolvePluginsRelativeTo: Pinned<Buf> | null,
  ) {}

  moved(): Options {
    return new Options(
      this.patterns.moved(),
      this.config,
      this.configLookup,
      this.flavor,
      this.toolSpecificFlags.moved(),
      this.ext,
      this.global.moved(),
      this.globals.moved(),
      this.parser,
      this.parserOptions.moved(),
      this.settings.moved(),
      this.plugin.moved(),
      this.bunfigPlugins.moved(),
      this.rule.moved(),
      this.bunfigRules.moved(),
      this.bunfig.moved(),
      this.hasBunfigSection,
      this.isBunfigFromFlag,
      this.configIsFromBunfig,
      this.suppressionsLocationIsFromFlag,
      this.wildcards.moved(),
      this.overrides.moved(),
      this.commandLineOptions,
      this.fix,
      this.fixDryRun,
      this.fixType,
      this.ignore,
      this.ignorePattern.moved(),
      this.bunfigIgnorePatternCount,
      this.only,
      this.stdin,
      this.stdinFilename,
      this.quiet,
      this.maxWarnings,
      this.outputFile,
      this.format,
      this.color,
      this.inlineConfig,
      this.reportUnusedDisableDirectives,
      this.reportUnusedDisableDirectivesSeverity,
      this.reportUnusedInlineConfigs,
      this.errorOnUnmatchedPattern,
      this.exitOnFatalError,
      this.warnIgnored,
      this.passOnNoPatterns,
      this.printConfig,
      this.doctor,
      this.suppressAll,
      this.suppressRule,
      this.suppressionsLocation,
      this.pruneSuppressions,
      this.passOnUnprunedSuppressions,
      this.envInfo,
      this.version,
      this.help,
      this.ignoredFlags.moved(),
      this.fixSuggestions,
      this.fixDangerously,
      this.fixSafely,
      this.rules,
      this.explain,
      this.plugins.moved(),
      this.typeAware,
      this.inferGlobals,
      this.infersGlobalsByOptions,
      this.tsconfig,
      this.threads,
      this.timing,
      this.all,
      this.listFiles,
      this.init,
      this.typeCheck,
      this.cwd,
      this.filters.moved(),
      this.denyWarnings,
      this.silent,
      this.ignorePath,
      this.bunfigIgnoreFileName,
      this.pipes.moved(),
      this.disableNestedConfig,
      this.allowUnsupported,
      this.nativePluginRules,
      this.bunFormatDefaults,
      this.eslintrc,
      this.env.moved(),
      this.rulesdir.moved(),
      this.resolvePluginsRelativeTo,
    );
  }

  clone(this: Pinned<Options>): Options {
    const config = this.config;
    const ext = this.ext;
    const parser = this.parser;
    const commandLineOptions = this.commandLineOptions;
    const fixType = this.fixType;
    const only = this.only;
    const stdinFilename = this.stdinFilename;
    const outputFile = this.outputFile;
    const format = this.format;
    const printConfig = this.printConfig;
    const suppressRule = this.suppressRule;
    const suppressionsLocation = this.suppressionsLocation;
    const explain = this.explain;
    const tsconfig = this.tsconfig;
    const cwd = this.cwd;
    const ignorePath = this.ignorePath;
    const bunfigIgnoreFileName = this.bunfigIgnoreFileName;
    const bunFormatDefaults = this.bunFormatDefaults;
    const pluginsRelativeTo = this.resolvePluginsRelativeTo;
    return new Options(
      vecOf(this.patterns.all().map(x => pinned(x.clone()))),
      config !== null ? config.clone() : null,
      this.configLookup,
      this.flavor,
      vecOf(this.toolSpecificFlags.all().map(x => x.clone())),
      ext !== null ? vecOf(ext.all().map(x => pinned(x.clone()))) : null,
      vecOf(this.global.all().map(x => pinned(x.clone()))),
      vecOf(this.globals.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
      parser !== null ? parser.clone() : null,
      vecOf(this.parserOptions.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
      vecOf(this.settings.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
      vecOf(this.plugin.all().map(x => pinned(x.clone()))),
      vecOf(this.bunfigPlugins.all().map(x => x.clone())),
      vecOf(this.rule.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
      recordsOver(recordsMade(this.bunfigRules.length, i => pinned(this.bunfigRules.room[i].clone()))),
      this.bunfig.clone(),
      this.hasBunfigSection,
      this.isBunfigFromFlag,
      this.configIsFromBunfig,
      this.suppressionsLocationIsFromFlag,
      vecOf(this.wildcards.all().map(x => x.clone())),
      recordsOver(recordsMade(this.overrides.length, i => pinned(this.overrides.room[i].clone()))),
      commandLineOptions !== null ? commandLineOptions.clone() : null,
      this.fix,
      this.fixDryRun,
      fixType !== null ? fixType.clone() : null,
      this.ignore,
      vecOf(this.ignorePattern.all().map(x => pinned(x.clone()))),
      this.bunfigIgnorePatternCount,
      only !== null ? cloneOnly(only) : null,
      this.stdin,
      stdinFilename !== null ? stdinFilename.clone() : null,
      this.quiet,
      this.maxWarnings,
      outputFile !== null ? outputFile.clone() : null,
      format !== null ? format.clone() : null,
      this.color,
      this.inlineConfig,
      this.reportUnusedDisableDirectives,
      this.reportUnusedDisableDirectivesSeverity,
      this.reportUnusedInlineConfigs,
      this.errorOnUnmatchedPattern,
      this.exitOnFatalError,
      this.warnIgnored,
      this.passOnNoPatterns,
      printConfig !== null ? printConfig.clone() : null,
      this.doctor,
      this.suppressAll,
      suppressRule !== null ? vecOf(suppressRule.all().map(x => pinned(x.clone()))) : null,
      suppressionsLocation !== null ? suppressionsLocation.clone() : null,
      this.pruneSuppressions,
      this.passOnUnprunedSuppressions,
      this.envInfo,
      this.version,
      this.help,
      this.ignoredFlags.clone(),
      this.fixSuggestions,
      this.fixDangerously,
      this.fixSafely,
      this.rules,
      explain !== null ? explain.clone() : null,
      this.plugins.clone(),
      this.typeAware,
      this.inferGlobals,
      this.infersGlobalsByOptions,
      tsconfig !== null ? tsconfig.clone() : null,
      this.threads,
      this.timing,
      this.all,
      this.listFiles,
      this.init,
      this.typeCheck,
      cwd !== null ? cwd.clone() : null,
      vecOf(this.filters.all().map(x => [x[0], pinned(x[1].clone())])),
      this.denyWarnings,
      this.silent,
      ignorePath !== null ? ignorePath.clone() : null,
      bunfigIgnoreFileName !== null ? bunfigIgnoreFileName.clone() : null,
      vecOf(this.pipes.all().map(x => [pinned(x[0].clone()), pinned(x[1].clone())])),
      this.disableNestedConfig,
      this.allowUnsupported,
      cloneNativePlugins(this.nativePluginRules),
      bunFormatDefaults !== null ? bunFormatDefaults.clone() : null,
      this.eslintrc,
      vecOf(this.env.all().map(x => pinned(x.clone()))),
      vecOf(this.rulesdir.all().map(x => pinned(x.clone()))),
      pluginsRelativeTo !== null ? pluginsRelativeTo.clone() : null,
    );
  }

  static default(): Options {
    "use inline";
    return new Options(
      /* patterns */ new Vec<Pinned<Buf>>(),
      /* config */ null,
      /* configLookup */ true,
      /* flavor */ null,
      new Vec<ToolSpecificFlag>(),
      /* ext */ null,
      /* global */ new Vec<Pinned<Buf>>(),
      /* globals */ new Vec<[Pinned<Buf>, Json]>(),
      /* parser */ null,
      /* parserOptions */ new Vec<[Pinned<Buf>, Json]>(),
      /* settings */ new Vec<[Pinned<Buf>, Json]>(),
      /* plugin */ new Vec<Pinned<Buf>>(),
      new Vec<BunfigPlugin>(),
      /* rule */ new Vec<[Pinned<Buf>, Json]>(),
      new Records<BunfigRule>(),
      /* bunfig */ Buf.ofText("bunfig.toml"),
      /* hasBunfigSection */ false,
      /* isBunfigFromFlag */ false,
      /* configIsFromBunfig */ false,
      /* suppressionsLocationIsFromFlag */ false,
      /* wildcards */ new Vec<Wildcard>(),
      /* overrides */ new Records<Override>(),
      /* commandLineOptions */ null,
      /* fix */ false,
      /* fixDryRun */ false,
      /* fixType */ null,
      /* ignore */ true,
      /* ignorePattern */ new Vec<Pinned<Buf>>(),
      /* bunfigIgnorePatternCount */ 0,
      /* only */ null,
      /* stdin */ false,
      /* stdinFilename */ null,
      /* quiet */ false,
      /* maxWarnings */ -1n,
      /* outputFile */ null,
      /* format */ null,
      /* color */ null,
      /* inlineConfig */ true,
      /* reportUnusedDisableDirectives */ false,
      /* reportUnusedDisableDirectivesSeverity */ null,
      /* reportUnusedInlineConfigs */ null,
      /* errorOnUnmatchedPattern */ true,
      /* exitOnFatalError */ false,
      /* warnIgnored */ true,
      /* passOnNoPatterns */ false,
      /* printConfig */ null,
      /* doctor */ false,
      /* suppressAll */ false,
      /* suppressRule */ null,
      /* suppressionsLocation */ null,
      /* pruneSuppressions */ false,
      /* passOnUnprunedSuppressions */ false,
      /* envInfo */ false,
      /* version */ false,
      /* help */ false,
      /* ignoredFlags */ new Vec<Bytes>(),
      /* fixSuggestions */ false,
      /* fixDangerously */ false,
      /* fixSafely */ false,
      /* rules */ false,
      /* explain */ null,
      /* plugins */ new Vec<[Bytes, boolean]>(),
      /* typeAware */ null,
      /* inferGlobals */ null,
      /* infersGlobalsByOptions */ false,
      /* tsconfig */ null,
      /* threads */ 0,
      /* timing */ false,
      /* all */ false,
      /* listFiles */ false,
      /* init */ false,
      /* typeCheck */ false,
      /* cwd */ null,
      /* filters */ new Vec<[Severity, Pinned<Buf>]>(),
      /* denyWarnings */ false,
      /* silent */ false,
      /* ignorePath */ null,
      /* bunfigIgnoreFileName */ null,
      /* pipes */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
      /* disableNestedConfig */ false,
      /* allowUnsupported */ false,
      /* nativePluginRules */ { kind: NativePluginsKind.All },
      /* bunFormatDefaults */ null,
      /* eslintrc */ true,
      /* env */ new Vec<Pinned<Buf>>(),
      /* rulesdir */ new Vec<Pinned<Buf>>(),
      /* resolvePluginsRelativeTo */ null,
    );
  }

  /**
   * Applies the flag `name`. `value` is `null` for a flag that doesn't take one. `isOn` is false if it's written
   * `--no-..`.
   */
  set(this: Pinned<Options>, name: Bytes, value: Bytes | null, isOn: boolean): void {
    const text = value ?? NOTHING;
    const isOxlintOnly =
      isSame(name, OXLINT_ONLY[0]) ||
      isSame(name, OXLINT_ONLY[1]) ||
      isSame(name, OXLINT_ONLY[2]) ||
      isSame(name, OXLINT_ONLY[3]) ||
      isSame(name, OXLINT_ONLY[4]) ||
      isSame(name, OXLINT_ONLY[5]) ||
      isSame(name, OXLINT_ONLY[6]) ||
      isSame(name, OXLINT_ONLY[7]) ||
      endsWithText(name, "-plugin");
    const isEslintOnly = ESLINT_ONLY.some(other => isSame(other, name));
    if (isOxlintOnly || isEslintOnly)
      this.toolSpecificFlags.push(new ToolSpecificFlag(isOxlintOnly ? Tool.Oxlint : Tool.Eslint, name, /* value */ Buf.of(text), isOn));
    if (isText(name, "config")) {
      this.config = Buf.of(text);
      this.configIsFromBunfig = false;
    } else if (isText(name, "config-lookup")) {
      this.configLookup = isOn;
    } else if (isText(name, "flavor")) {
      let tool: Tool;
      if (isText(text, "eslint")) {
        tool = Tool.Eslint;
      } else if (isText(text, "oxlint")) {
        tool = Tool.Oxlint;
      } else {
        error_Unit([letters('--flavor must be eslint or oxlint, not "'), text, letters('"')]);
        return;
      }
      this.flavor = tool as Tool | null;
    } else if (isText(name, "rule")) {
      const parsed = pinned(new Vec<[Pinned<Buf>, Json]>());
      cliObject(name, text, parsed);
      const all = parsed.all();
      const yes = pinned(new Vec<[Pinned<Buf>, Json]>());
      const no = pinned(new Vec<[Pinned<Buf>, Json]>());
      for (const item of all) {
        if (Wildcard.pluginOf(item[0].bytes()) !== null) yes.push(item);
        else no.push(item);
      }
      const bufs = yes.all();
      for (const [id, setting] of bufs) {
        const array = jsonAsArray(setting);
        const severity = array !== null ? (array.length > 0 ? array[0] : null) : null;
        const severity2 = severity ?? setting;
        if (severityOf(severity2) !== Severity.Off) throw new ThrownUsageError(Wildcard.mustBeOff(id.bytes()));
        this.wildcards.push(new Wildcard(id, null));
      }
      // The flag overrides bunfig.toml's entries for these rules.
      const bunfigRules = this.bunfigRules.all();
      for (let at = 0; at < bunfigRules.length; at++) {
        const bunfigRule = bunfigRules[at];
        if (at < this.rule.length) {
          const it = this.rule.room[at];
          if (no.all().some(x => isSame(x[0].bytes(), it[0].bytes()))) bunfigRule.setting = null as Json | null;
        }
      }
      merge(this.rule, no);
    } else if (isText(name, "global")) {
      const list = pinned(cliList(text));
      this.global.add(list.all());
    } else if (isText(name, "parser-options")) {
      cliObject(name, text, this.parserOptions);
    } else if (isText(name, "ext")) {
      if (this.ext === null) this.ext = new Vec<Pinned<Buf>>();
      this.ext.add(cliList(text).all());
    } else if (isText(name, "fix")) {
      this.fix = isOn;
      this.fixSafely = isOn;
    } else if (isText(name, "fix-dry-run")) {
      this.fixDryRun = isOn;
    } else if (isText(name, "fix-type")) {
      for (const item of cliList(text).all()) {
        if (this.fixType === null) this.fixType = new Vec<FixType>();
        let fixType: FixType;
        if (isText(item.bytes(), "directive")) {
          fixType = FixType.Directive;
        } else if (isText(item.bytes(), "problem")) {
          fixType = FixType.Problem;
        } else if (isText(item.bytes(), "suggestion")) {
          fixType = FixType.Suggestion;
        } else if (isText(item.bytes(), "layout")) {
          fixType = FixType.Layout;
        } else {
          error_Unit([INVALID_FIX_TYPE]);
          return;
        }
        this.fixType.push(fixType);
      }
    } else if (isText(name, "ignore-pattern")) {
      this.ignorePattern.push(Buf.of(text));
    } else if (isText(name, "staged") || isText(name, "changed")) {
      const ref = new Ref<Only | null>(this.only);
      try {
        onlySet(ref, name, value, isOn);
      } finally {
        this.only = ref.value;
      }
    } else if (isText(name, "ignore")) {
      this.ignore = isOn;
    } else if (isText(name, "warn-ignored")) {
      this.warnIgnored = isOn;
    } else if (isText(name, "stdin")) {
      this.stdin = isOn;
    } else if (isText(name, "stdin-filename")) {
      this.stdinFilename = Buf.of(text);
    } else if (isText(name, "quiet")) {
      this.quiet = isOn;
    } else if (isText(name, "max-warnings")) {
      const count = isUtf8(text) ? parseI64(latin1(text), 10) : null;
      if (count !== null) this.maxWarnings = count;
      else error_Unit([INVALID_VALUE_FOR, text, letters(".")]);
    } else if (isText(name, "format")) {
      this.format = Buf.of(text);
    } else if (isText(name, "output-file")) {
      this.outputFile = Buf.of(text);
    } else if (isText(name, "color")) {
      this.color = isOn;
    } else if (isText(name, "inline-config")) {
      this.inlineConfig = isOn;
    } else if (isText(name, "report-unused-disable-directives")) {
      this.reportUnusedDisableDirectives = isOn;
    } else if (isText(name, "report-unused-disable-directives-severity")) {
      this.reportUnusedDisableDirectivesSeverity = cliSeverity(name, text);
    } else if (isText(name, "report-unused-inline-configs")) {
      this.reportUnusedInlineConfigs = cliSeverity(name, text);
    } else if (isText(name, "error-on-unmatched-pattern")) {
      this.errorOnUnmatchedPattern = isOn;
    } else if (isText(name, "pass-on-no-patterns")) {
      this.passOnNoPatterns = isOn;
    } else if (isText(name, "exit-on-fatal-error")) {
      this.exitOnFatalError = isOn;
    } else if (isText(name, "print-config")) {
      this.printConfig = Buf.of(text);
    } else if (isText(name, "doctor")) {
      this.doctor = isOn;
    } else if (isText(name, "type-aware")) {
      this.typeAware = isOn;
    } else if (isText(name, "infer-globals")) {
      this.inferGlobals = isOn;
    } else if (isText(name, "tsconfig") || isText(name, "project")) {
      this.tsconfig = Buf.of(text);
    } else if (isText(name, "threads") || isText(name, "concurrency")) {
      if (!(isText(name, "concurrency") && (isText(text, "auto") || isText(text, "off")))) {
        const count = parseDecimal<usize>(text, usizeTryFromTryFrom, usizeTryFromWide);
        if (count !== null && (count > 0 || isText(name, "threads"))) {
          // For oxlint, 0 means one thread per core.
          this.threads = count;
        } else {
          if (isText(name, "concurrency")) {
            error_Unit([letters("Option concurrency: '"), text, letters("' is not a positive integer, 'auto' or 'off'.")]);
            return;
          }
          error_Unit([letters('--threads takes a number, not "'), text, letters('"')]);
        }
      }
    } else if (isText(name, "timing")) {
      this.timing = isOn;
    } else if (isText(name, "all")) {
      this.all = isOn;
    } else if (isText(name, "list-files")) {
      this.listFiles = isOn;
    } else if (isText(name, "init")) {
      this.init = isOn;
    } else if (isText(name, "cwd")) {
      this.cwd = Buf.of(text);
    } else if (isText(name, "help")) {
      this.help = isOn;
    } else if (isText(name, "help-all")) {
      this.help = isOn;
      this.all = isOn;
    } else if (isText(name, "version")) {
      this.version = isOn;
    } else if (isText(name, "suppress-all")) {
      this.suppressAll = isOn;
    } else if (isText(name, "suppress-rule")) {
      if (this.suppressRule === null) this.suppressRule = new Vec<Pinned<Buf>>();
      this.suppressRule.add(cliList(text).all());
    } else if (isText(name, "suppressions-location")) {
      this.suppressionsLocation = Buf.of(text);
      this.suppressionsLocationIsFromFlag = true;
    } else if (isText(name, "prune-suppressions")) {
      this.pruneSuppressions = isOn;
    } else if (isText(name, "pass-on-unpruned-suppressions")) {
      this.passOnUnprunedSuppressions = isOn;
    } else if (!isText(name, "stats")) {
      if (isText(name, "env-info")) {
        this.envInfo = isOn;
      } else if (isText(name, "parser")) {
        this.parser = Buf.of(text);
      } else if (isText(name, "plugin")) {
        const list = pinned(cliList(text));
        this.plugin.add(list.all());
      } else if (isText(name, "allow") || isText(name, "warn") || isText(name, "deny")) {
        const severity = isText(name, "allow") ? Severity.Off : isText(name, "warn") ? Severity.Warn : Severity.Error;
        const pluginOf = Wildcard.pluginOf(text);
        if (pluginOf === null) this.filters.push([severity, Buf.of(text)]);
        else if (pluginOf !== null && (severity as Severity) === Severity.Off) this.wildcards.push(new Wildcard(Buf.of(text), null));
        else throw new ThrownUsageError(Wildcard.mustBeOff(text));
      } else if (isText(name, "deny-warnings")) {
        this.denyWarnings = isOn;
      } else if (isText(name, "silent")) {
        this.silent = isOn;
      } else if (isText(name, "ignore-path")) {
        this.ignorePath = Buf.of(text);
        this.bunfigIgnoreFileName = null;
      } else if (isText(name, "disable-nested-config")) {
        this.disableNestedConfig = isOn;
      } else if (isText(name, "allow-unsupported")) {
        this.allowUnsupported = isOn;
      } else if (isText(name, "native-plugin-rules")) {
        const which = caught(() => nativePluginsParse(text), ThrownU8s);
        if (!(which instanceof ThrownU8s)) {
          this.nativePluginRules = which;
        } else {
          const name = which.error;
          const all = pinned(new Vec<string>());
          for (const item of PLUGIN_ALL) {
            if (pluginFollows(item) === null) continue;
            all.push(pluginPrefix(item));
          }
          error_Unit([
            letters('Unknown plugin "'),
            name,
            letters('" in --native-plugin-rules\n  Available plugins: '),
            bytesNear(all.all().join(", ")),
          ]);
        }
      } else if (isText(name, "eslintrc")) {
        this.eslintrc = isOn;
      } else if (isText(name, "env")) {
        const list = pinned(cliList(text));
        this.env.add(list.all());
      } else if (isText(name, "rulesdir")) {
        const list = pinned(cliList(text));
        this.rulesdir.add(list.all());
      } else if (isText(name, "resolve-plugins-relative-to")) {
        this.resolvePluginsRelativeTo = Buf.of(text);
      } else if (isText(name, "fix-suggestions")) {
        this.fix = this.fix || isOn;
        this.fixSuggestions = isOn;
      } else if (isText(name, "fix-dangerously")) {
        this.fix = this.fix || isOn;
        this.fixDangerously = isOn;
      } else if (isText(name, "type-check")) {
        // Type errors are what `bun check` reports.
        this.typeCheck = isOn;
      } else if (isText(name, "rules")) {
        this.rules = isOn;
      } else if (isText(name, "explain")) {
        this.explain = Buf.of(text);
      } else if (isOn && endsWithText(name, "-plugin")) {
        const plugin = cut(name, 0, name.length - 7);
        const plugin2 = stripPrefix(plugin, "disable-");
        this.plugins.push(plugin2 !== null ? [plugin2, false] : [plugin, true]);
      } else {
        if (isText(name, "cache-strategy") && !(isText(text, "metadata") || isText(text, "content"))) {
          error_Unit([letters("Option cache-strategy: '"), text, letters("' not one of metadata or content.")]);
          return;
        }
        if (!(
          isText(name, "debug") ||
          isText(name, "flag") ||
          isText(name, "cache-file") ||
          isText(name, "cache-location") ||
          isText(name, "cache-strategy")
        )) {
          if (isOn && !this.ignoredFlags.all().some(other => isSame(other, name))) this.ignoredFlags.push(name);
        }
      }
    }
  }

  /** Same as passing `options` with `--parser-options`. */
  addParserOptions(this: Pinned<Options>, options: Pinned<Vec<[Pinned<Buf>, Json]>>): void {
    merge(this.parserOptions, options);
  }

  /** Call after reading bunfig.toml. A key is never rejected as another tool's flag. */
  clearToolSpecificFlags(this: Pinned<Options>): void {
    this.toolSpecificFlags.length = 0;
  }

  /** Returns the first flag that can't work with a `flavor` config, as written, and the tool it belongs to. */
  firstUnsupportedFlag(this: Pinned<Options>, flavor: Flavor): [Pinned<Buf>, Bytes] | null {
    const result = this.toolSpecificFlags.all().find(item => item.isUnsupportedWith(flavor)) ?? null;
    if (result === null) return null;
    return result.spellingAndTool();
  }

  /** `args` is everything after `lint` on the command line. */
  static parse(args: Lasting<Bytes[]>): Options {
    return Options.default().with(args);
  }

  /**
   * `self` has the options parsed from the bunfig at `path`, which is relative to the working directory. Paths in it
   * are relative to `Options.bunfigBaseDirectory`. `isNamed` becomes `Options.isBunfigFromFlag`.
   */
  fromBunfigAt(this: Pinned<Options>, path: Bytes, isNamed: boolean, cwd: Bytes): Options {
    this.bunfig.become(fromNative(path));
    this.hasBunfigSection = true;
    this.isBunfigFromFlag = isNamed;
    this.configIsFromBunfig = this.config !== null;
    this.suppressionsLocationIsFromFlag = false;
    this.bunfigIgnorePatternCount = this.ignorePattern.length;
    const ignorePath = this.ignorePath;
    this.bunfigIgnoreFileName = ignorePath !== null ? ignorePath.clone() : null;
    const directory = pinned(Buf.of(dirname(this.bunfig.bytes())));
    if (!isText(directory.bytes(), ".") && !isNamed) {
      const all: Lasting<Aim<Pinned<Buf> | null>[]> = [
        new ToConfigOfOptions(this),
        new ToIgnorePathOfOptions(this),
        new ToSuppressionsLocationOfOptions(this),
        new ToTsconfigOfOptions(this),
      ];
      for (let i = 0; i < all.length; i++) {
        const it: Pinned<Buf> | null = aimed(all[i]);
        if (it === null) continue;
        const portable = pinned(fromNative(it.bytes()));
        if (!isAbsolute(portable.bytes())) it.become(joinNormalized(directory.bytes(), portable.bytes()));
      }
    }
    this.rebaseSettingsPaths(cwd);
    return this.moved();
  }

  /** Reads any named pipes passed to `--config` and `--ignore-path`. See `fs::NamedPipes::load`. */
  loadPipes(this: Pinned<Options>, cwd: Bytes): void {
    const named = pinned(new Vec<Pinned<Buf>>());
    if (!this.configIsFromBunfig) {
      const config = this.config;
      const buf: Pinned<Buf> | null = config !== null ? config.clone() : null;
      if (buf !== null) named.push(buf);
    }
    if (this.bunfigIgnoreFileName === null) {
      const ignorePath = this.ignorePath;
      const buf: Pinned<Buf> | null = ignorePath !== null ? ignorePath.clone() : null;
      if (buf !== null) named.push(buf);
    }
    namedPipesLoad(this.pipes, cwd, named.all());
  }

  /**
   * Returns `rules` with the paths and patterns in their options rebased. `ruleLocations` has each rule's location
   * in bunfig.toml. Rules resolve those paths from the working directory, but in bunfig.toml they're written
   * relative to the file.
   */
  rebaseRulePaths(
    this: Pinned<Options>,
    rules: Lasting<[Pinned<Buf>, Json][]>,
    ruleLocations: Lasting<BunfigRule[]>,
    isOxlint: boolean,
    cwd: Bytes,
  ): Vec<[Pinned<Buf>, Json]> {
    const rules2 = pinned(vecOf<[Pinned<Buf>, Json]>(rules.map(x => [x[0].clone(), jsonClone(x[1])])));
    const directory = this.relativeBunfigDirectory();
    if (directory === null) return rules2.moved();
    const all = rules2.all();
    for (let at = 0; at < all.length; at++) {
      const id = all[at][0];
      // `--rule` may have replaced this entry.
      const bunfigSetting = at < ruleLocations.length ? ruleLocations[at].setting : null;
      if (!(bunfigSetting !== null && jsonEq(bunfigSetting, all[at][1]))) continue;
      const [prefix, name] = parseRuleId(id.bytes());
      const shorthand = pinned(pluginShorthand(prefix));
      let found: boolean = false;
      for (const item of PLUGIN_ALL) {
        if (!pluginSpellings(item).some(x => isText(shorthand.bytes(), x))) continue;
        if (item === Plugin.Import) {
          found = true;
          break;
        }
      }
      if (!found) continue;
      // A pattern matched against a file's full path means the same from any directory if it starts with `**/`. A
      // pattern used to find files doesn't.
      let keys: Lasting<Bytes[]>;
      let findsFiles: boolean;
      if (isText(name, "no-restricted-paths")) {
        keys = [letters("basePath")];
        findsFiles = false;
      } else if (isText(name, "no-unassigned-import") && !isOxlint) {
        // oxlint matches them against the import specifier as written.
        keys = [letters("allow")];
        findsFiles = false;
      } else if (isText(name, "no-unused-modules")) {
        keys = REBASE_RULE_PATHS_TABLE;
        findsFiles = true;
      } else if (isText(name, "no-extraneous-dependencies")) {
        keys = REBASE_RULE_PATHS_PACKAGE_DIR_ETC;
        findsFiles = false;
      } else {
        continue;
      }
      const x = all[at][1];
      if (x.kind !== JsonKind.Array) continue;
      const parts = x.value;
      const x2 = 1 < parts.length ? parts.room[1] : null;
      if (!(x2 !== null && x2.kind === JsonKind.Object)) continue;
      const options = x2.value;
      // Options that default to the working directory.
      const defaultOption: [Bytes, Json] | null = isText(name, "no-restricted-paths")
        ? [letters("basePath"), { kind: JsonKind.String, value: Buf.ofText(".") }]
        : isText(name, "no-unused-modules")
          ? [letters("src"), { kind: JsonKind.Array, value: pinned(vecOf([{ kind: JsonKind.String, value: Buf.ofText(".") }])) }]
          : null;
      const bytes: [Bytes, Json] | null =
        defaultOption !== null ? (!options.all().some(x => isSame(x[0].bytes(), defaultOption[0])) ? defaultOption : null) : null;
      if (bytes !== null) {
        const [key, value] = bytes;
        options.push([Buf.of(key), value]);
      }
      const bufs = options.all();
      for (let i = 0; i < bufs.length; i++) {
        const all = bufs[i][0];
        if (!keys.some(other => isSame(other, all.bytes()))) continue;
        const key = bufs[i][0];
        const x = bufs[i][1];
        if (isText(name, "no-unassigned-import") && x.kind === JsonKind.Array) {
          // They're also matched against package names as written, like `dotenv/config`. An entry is treated
          // as a package name if nothing with that name exists next to bunfig.toml.
          const jsons = x.value.all();
          for (let i2 = 0; i2 < jsons.length; i2++) {
            const it = jsonAsStr(jsons[i2]);
            if (it === null) continue;
            const first = stripPrefix(it, "!") ?? it;
            const firstSplit = split(first, letters("/")).next() ?? NOTHING;
            const holds =
              containsAny(firstSplit, letters("*?[{(")) ||
              (firstSplit.length === 1 && firstSplit[0] === ch(".")) ||
              isText(firstSplit, "..") ||
              holdsFor(pinned(joinNormalized(directory, firstSplit)), sibling => exists(resolve(cwd, sibling.bytes()).bytes()));
            if (!holds) continue;
            const ref = new Ref<Json>(jsons[i2]);
            prependDirectory(directory, ref, findsFiles);
            jsons[i2] = ref.value;
          }
        } else {
          if (isText(key.bytes(), "basePath") && x.kind === JsonKind.String && x.value.length === 0) {
            // `path.resolve(cwd, "")`
            x.value.become(Buf.of(directory));
          } else if (isText(key.bytes(), "packageDir") && x.kind === JsonKind.Array) {
            const jsons = x.value.all();
            for (let i2 = 0; i2 < jsons.length; i2++) {
              const it = jsons[i2];
              if (it.kind === JsonKind.String && it.value.length === 0) {
                it.value.become(Buf.of(directory));
              } else {
                const ref = new Ref<Json>(jsons[i2]);
                prependDirectory(directory, ref, findsFiles);
                jsons[i2] = ref.value;
              }
            }
          } else {
            const ref = new Ref<Json>(bufs[i][1]);
            prependDirectory(directory, ref, findsFiles);
            bufs[i] = [bufs[i][0], ref.value];
          }
        }
      }
    }
    return rules2.moved();
  }

  /** The bunfig.toml in a parent of the working directory, if its `[lint]` section was read. */
  bunfigAbove(this: Pinned<Options>): Bytes | null {
    return this.relativeBunfigDirectory() !== null && this.hasBunfigSection ? this.bunfig.bytes() : null;
  }

  /** The relative path from the working directory to the parent directory that has bunfig.toml. */
  relativeBunfigDirectory(this: Pinned<Options>): Bytes | null {
    "use inline";
    const directory = dirname(this.bunfig.bytes());
    return !isText(directory, ".") && !this.isBunfigFromFlag ? directory : null;
  }

  /**
   * Rebases the paths in `settings` and `parserOptions`, which at this point only came from bunfig.toml. See
   * `Options.rebaseRulePaths`.
   */
  rebaseSettingsPaths(this: Pinned<Options>, cwd: Bytes): void {
    const relativeBunfigDirectory = this.relativeBunfigDirectory();
    if (relativeBunfigDirectory === null) return;
    const directory = pinned(Buf.of(relativeBunfigDirectory));
    // Every path option that the rules' `requireResolver` reads.
    const all = this.overrides.all();
    const bufs: Lasting<Pinned<Vec<[Pinned<Buf>, Json]>>[]> = [this.settings];
    for (const part of bufs) {
      const partBufs = part.all();
      for (let i = 0; i < partBufs.length; i++) {
        const key = partBufs[i][0];
        if (isText(key.bytes(), "import/resolver") || isText(key.bytes(), "import-x/resolver")) {
          // "backward compatibility"
          const ref = new Ref<Json>(partBufs[i][1]);
          rebaseResolver(directory.bytes(), cwd, ref);
          partBufs[i] = [partBufs[i][0], ref.value];
        } else if (isText(key.bytes(), "import/resolve")) {
          const ref = new Ref<Json>(partBufs[i][1]);
          rebaseResolverOptions(directory.bytes(), cwd, letters("node"), ref);
          partBufs[i] = [partBufs[i][0], ref.value];
        }
      }
    }
    for (const item of all) {
      const bufs = item.settings.all();
      for (let i = 0; i < bufs.length; i++) {
        const key = bufs[i][0];
        if (isText(key.bytes(), "import/resolver") || isText(key.bytes(), "import-x/resolver")) {
          const ref = new Ref<Json>(bufs[i][1]);
          rebaseResolver(directory.bytes(), cwd, ref);
          bufs[i] = [bufs[i][0], ref.value];
        } else if (isText(key.bytes(), "import/resolve")) {
          const ref = new Ref<Json>(bufs[i][1]);
          rebaseResolverOptions(directory.bytes(), cwd, letters("node"), ref);
          bufs[i] = [bufs[i][0], ref.value];
        }
      }
    }
    // `project` is relative to `tsconfigRootDir`.
    const hasRoot = this.parserOptions.all().some(x => isText(x[0].bytes(), "tsconfigRootDir"));
    const key = hasRoot ? letters("tsconfigRootDir") : letters("project");
    const bufs2 = this.parserOptions.all();
    for (let i = 0; i < bufs2.length; i++) {
      if (!isSame(bufs2[i][0].bytes(), key)) continue;
      const buf = bufs2[i];
      const ref = new Ref<Json>(bufs2[i][1]);
      prependDirectory(directory.bytes(), ref, true);
      bufs2[i] = [bufs2[i][0], ref.value];
    }
  }

  /** True if the options mention a rule that compares a file with `bun fmt`'s output, and so needs `[fmt]`. */
  mentionsFormatRule(this: Pinned<Options>): boolean {
    const all = this.overrides.all();
    const severitys = this.filters.all();
    const bufs = this.rule.all();
    let found: boolean = false;
    outer: {
      for (const buf of bufs) {
        const it = buf[0].bytes();
        if (isText(it, "bun/format") || isText(it, "prettier/prettier")) {
          found = true;
          break outer;
        }
      }
      for (const item of all) {
        for (const rule of item.rules.all()) {
          const it = rule[0].bytes();
          if (isText(it, "bun/format") || isText(it, "prettier/prettier")) {
            found = true;
            break outer;
          }
        }
      }
      for (const severity of severitys) {
        const it = severity[1].bytes();
        if (isText(it, "bun/format") || isText(it, "prettier/prettier")) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }

  /**
   * The directory that paths and patterns in bunfig.toml are relative to. It's the file's directory, so a run from
   * any directory in the project gets the same result. A file passed with `--config` can live anywhere, so then it's
   * the working directory.
   */
  bunfigBaseDirectory(this: Pinned<Options>, cwd: Bytes): Buf {
    if (this.isBunfigFromFlag) return Buf.of(cwd);
    return Buf.of(dirname(resolve(cwd, this.bunfig.bytes()).bytes()));
  }

  /**
   * Like `Options.parse`, but flags that aren't passed keep their value from `defaults`, which come from
   * `lint`.
   */
  static parseWithDefaults(defaults: Pinned<Options>, args: Lasting<Bytes[]>): Options {
    const fromArgs = pinned(Options.parse(args));
    // ESLint rejects the flag together with `..-severity`. Either one replaces the default.
    if (
      args.some(x => {
        const name = stripPrefix(x, "--") ?? NOTHING;
        return startsWithText(stripPrefix(name, "no-") ?? name, "report-unused-disable-directives");
      })
    ) {
      defaults.reportUnusedDisableDirectives = false;
      defaults.reportUnusedDisableDirectivesSeverity = null;
    }
    // ESLint rejects `--fix-type` in a run that doesn't fix. As a default, it only applies to runs that do.
    if (!fromArgs.fix && !fromArgs.fixDryRun) defaults.fixType = null as Pinned<Vec<FixType>> | null;
    if (defaults.overrides.length !== 0 || fromArgs.wildcards.length !== 0) defaults.commandLineOptions = fromArgs;
    return defaults.with(args);
  }

  with(this: Pinned<Options>, args: Lasting<Bytes[]>): Options {
    // Flags that oxlint spells differently.
    const rewritten = pinned(new Vec<Bytes>());
    const count = args.length;
    for (let at = 0; at < args.length; at++) {
      const arg = args[at];
      if (isText(arg, "-V")) {
        rewritten.push(letters("--version"));
      } else if (isText(arg, "--infer-globals=fast")) {
        this.infersGlobalsByOptions = true;
      } else if (isText(arg, "--no-native-plugin-rules")) {
        // Negates a flag that takes a value.
        rewritten.push(letters("--native-plugin-rules=false"));
      } else if (startsWithText(arg, "--debug=")) {
        const debugOptions = cut(arg, 8);
        const cannotParse = pinned(concat(letters("couldn't parse `"), debugOptions, letters("`: ")));
        const iterator = split(debugOptions, letters(","));
        for (let option = iterator.iteratorNext(); option !== null; option = iterator.iteratorNext()) {
          let bytes: Bytes;
          if (isText(option, "files") && isText(debugOptions, "files")) {
            bytes = letters("--list-files");
          } else {
            if (isText(option, "files")) return error<Options>([cannotParse.bytes(), DEBUG_OPTION_FILES]);
            if (isText(option, "timings")) bytes = letters("--timing");
            else return error<Options>([cannotParse.bytes(), letters("'"), option, letters("' is not a known debug option")]);
          }
          rewritten.push(bytes);
        }
      } else {
        if (isText(arg, "--print-config")) {
          const at2 = at + 1;
          if (at2 >= args.length || startsWithText(args[at2], "-") || at + 1 === count) {
            // Used without a file, as with oxlint.
            rewritten.push(letters("--print-config="));
            continue;
          }
        }
        rewritten.push(arg);
      }
    }
    parse(PARAMS, rewritten.all(), argument => {
      "use noinline";
      if (argument.kind === ArgumentKind.Flag) {
        this.set(argument.name, argument.value, argument.isOn);
        return;
      }
      const pattern = argument.value;
      this.patterns.push(Buf.of(pattern));
    });
    return this.moved();
  }
}

/** The elements of optionator's `[String]`. */
function cliList(value: Bytes): Vec<Pinned<Buf>> {
  if (trimAscii(value).length === 0) return new Vec<Pinned<Buf>>();
  const iterator = split(value, letters(","));
  const all = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(Buf.of(trimAscii(next)));
  return all.moved();
}

function cliSeverity(name: Bytes, value: Bytes): Severity {
  if (isText(value, "off") || (value.length === 1 && value[0] === ch("0"))) return Severity.Off;
  if (isText(value, "warn") || (value.length === 1 && value[0] === ch("1"))) return Severity.Warn;
  if (isText(value, "error") || (value.length === 1 && value[0] === ch("2"))) return Severity.Error;
  return error<Severity>([letters("Option "), name, letters(": '"), value, letters("' not one of off, warn, error, 0, 1, or 2.")]);
}

function cliObject(name: Bytes, value: Bytes, into: Pinned<Vec<[Pinned<Buf>, Json]>>): void {
  const entries = isText(name, "rule") ? parseRules(value) : parseObject(value);
  if (entries === null) {
    error_Unit([letters("Invalid value for option '"), name, letters("' - expected type Object, received value: "), value, letters(".")]);
    return;
  }
  merge(into, entries);
}

/**
 * Prepends `directory` to `value`, which is a relative path or pattern, or a list of them. With `always`, also to
 * patterns that start with `** /`.
 */
function prependDirectory(directory: Bytes, value: Ref<Json>, always: boolean): void {
  const x = value.value;
  if (x.kind === JsonKind.Array) {
    const jsons = x.value.all();
    for (let i = 0; i < jsons.length; i++) {
      const ref = new Ref<Json>(jsons[i]);
      prependDirectory(directory, ref, always);
      jsons[i] = ref.value;
    }
    return;
  }
  if (x.kind === JsonKind.String) {
    const it = x.value;
    if (it.length !== 0) {
      const rest = stripPrefix(it.bytes(), "!");
      let negation: Bytes;
      let portable: Pinned<Buf>;
      if (rest !== null) {
        negation = letters("!");
        portable = fromNative(rest);
      } else {
        negation = NOTHING;
        portable = fromNative(it.bytes());
      }
      if (!isAbsolute(portable.bytes()) && (always || !startsWithText(portable.bytes(), "**/"))) {
        it.become(concat(negation, joinNormalized(directory, portable.bytes()).bytes()));
      }
    }
  }
}

/** optionator's `mergeRepeatedObjects` */
export function merge(into: Pinned<Vec<[Pinned<Buf>, Json]>>, entries: Pinned<Vec<[Pinned<Buf>, Json]>>): void {
  const all = entries.all();
  for (const [key, value] of all) {
    const bufs = into.all();
    let entry: Aim<[Pinned<Buf>, Json]> | null = null;
    for (let i = 0; i < bufs.length; i++) {
      if (isSame(bufs[i][0].bytes(), key.bytes())) {
        entry = oneOf(bufs, i);
        break;
      }
    }
    if (entry !== null) aim<[Pinned<Buf>, Json]>(entry, [aimed<[Pinned<Buf>, Json]>(entry)[0], value]);
    else into.push([key, value]);
  }
}

function optionsOf(json: Ref<Json>, key: Bytes): Aim<Json> | null {
  const x = json.value;
  if (x.kind !== JsonKind.Object) return null;
  const entries = x.value;
  const all = entries.all();
  let found: Aim<[Pinned<Buf>, Json]> | null = null;
  for (let i = 0; i < all.length; i++) {
    if (isSame(all[i][0].bytes(), key)) {
      found = oneOf<[Pinned<Buf>, Json]>(all, i);
      break;
    }
  }
  const result = found;
  if (result === null) return null;
  return new ToPlace<Json>(
    () => aimed<[Pinned<Buf>, Json]>(result)[1],
    json => {
      aim<[Pinned<Buf>, Json]>(result, [aimed<[Pinned<Buf>, Json]>(result)[0], json]);
    },
  );
}

function rebaseResolverOptions(directory: Bytes, cwd: Bytes, name: Bytes, options: Ref<Json>): void {
  // Matches its short name, its package name, or a path into the package.
  let text = isText(name, "node");
  if (!text) {
    const all = pinned(new Buf());
    for (const item of [letters("-resolver-"), letters("node")] as const) all.add(item);
    text = contains(name, all.bytes());
  }
  if (text) {
    // Made absolute, because `resolve` has its own handling of relative paths.
    const value = optionsOf(options, letters("paths"));
    if (value !== null) {
      const ref = new Ref<Json>(aimed(value));
      prependDirectory(resolve(cwd, directory).bytes(), ref, true);
      aim<Json>(value, ref.value);
      return;
    }
    return;
  }
  let holds = isText(name, "typescript");
  if (!holds) {
    const all = pinned(new Buf());
    for (const item of [letters("-resolver-"), letters("typescript")] as const) all.add(item);
    holds = contains(name, all.bytes());
  }
  if (holds) {
    const value = optionsOf(options, letters("project"));
    if (value !== null) {
      const ref = new Ref<Json>(aimed(value));
      prependDirectory(directory, ref, true);
      aim<Json>(value, ref.value);
    }
    const it = optionsOf(options, letters("tsconfig"));
    if (it !== null) {
      const ref = new Ref<Json>(aimed(it));
      const value = optionsOf(ref, letters("configFile"));
      aim<Json>(it, ref.value);
      if (value !== null) {
        const ref = new Ref<Json>(aimed(value));
        prependDirectory(directory, ref, true);
        aim<Json>(value, ref.value);
      }
    }
  }
}

function rebaseResolver(directory: Bytes, cwd: Bytes, resolver: Ref<Json>): void {
  const x = resolver.value;
  if (x.kind === JsonKind.Array) {
    const jsons = x.value.all();
    for (let i = 0; i < jsons.length; i++) {
      const ref = new Ref<Json>(jsons[i]);
      rebaseResolver(directory, cwd, ref);
      jsons[i] = ref.value;
    }
    return;
  }
  if (x.kind === JsonKind.Object) {
    const bufs = x.value.all();
    for (let i = 0; i < bufs.length; i++) {
      const ref = new Ref<Json>(bufs[i][1]);
      rebaseResolverOptions(directory, cwd, bufs[i][0].bytes(), ref);
      bufs[i] = [bufs[i][0], ref.value];
    }
  }
}
