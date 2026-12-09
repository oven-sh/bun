"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Records, recordsMade, recordsOver } from "../../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, int, letters } from "dough";
import { parseDecimal } from "../../../bun-core/fmt.ts";
import { splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { Help as ClapHelp, Names, ParamHelp, Values, paramSlicesConcat_83 } from "../../../clap/index.ts";
import { usizeTryFromTryFrom, usizeTryFromWide } from "../../../common/answers.ts";
import { ArgumentKind, Group, Help as DriverArgsHelp, error, error_Unit, parse } from "../args.ts";
import { namedPipesLoad } from "../fs.ts";
import { type Only, cloneOnly, onlySet } from "../git.ts";
import { dirname, fromNative, isAbsolute, joinNormalized, resolve } from "../../paths.ts";

const AS_NEEDED_DEFAULT: Bytes = letters("<b>as-needed<r> <d>(default)<r>, <b>consistent<r>, or <b>preserve<r>");
const CLI_OVERRIDE_DEFAULT: Bytes = letters("<b>cli-override<r> <d>(default)<r>, <b>file-override<r>, or <b>prefer-file<r>");
const SILENT_ERROR_WARN: Bytes = letters("<b>silent<r>, <b>error<r>, <b>warn<r>, <b>log<r> <d>(default)<r>, or <b>debug<r>");
const DO_NOT_WRITE_FAIL_IF: Bytes = letters("Do not write. Fail if formatting a file would change what it means");
const DO_NOT_WRITE_PRINT_THE: Bytes = letters("Do not write. Print the files that need formatting and exit with 1 if there are any");
const BYTES_FORMAT_SVELTE_COMPONENTS_DEFA: Bytes = letters("Format Svelte components (default without a Prettier or oxfmt config)");
const BYTES_FORMAT_SVELTE_COMPONENTS_D: Bytes = letters("Format Svelte components <d>(default without a Prettier or oxfmt config)<r>");

const INVALID_CONFIG_PRECEDENCE: Bytes = letters(
  'Invalid --config-precedence value. Expected "cli-override", "file-override" or "prefer-file", but received "',
);

const INVALID_FLAVOR_VALUE: Bytes = letters('Invalid --flavor value. Expected "oxfmt" or "prettier", but received "');
const INVALID_LOG_LEVEL: Bytes = letters('Invalid --log-level value. Expected "debug", "error", "log", "silent" or "warn", but received "');
const ONLY_FORMAT_FILES_THAT_ARE: Bytes = letters("Only format files that are staged in git, and stage them again");

const BYTES_ONLY_FORMAT_FILES_THAT_DIFFER_20: Bytes = letters(
  "Only format files that differ from a branch or commit <d>(default: the default branch)<r>",
);

const BYTES_ONLY_FORMAT_FILES_THAT_DIFFER_2: Bytes = letters(
  "Only format files that differ from a branch or commit (default: the default branch)",
);

const BYTES_ONLY_FORMAT_FILES_THAT_START_W: Bytes = letters("Only format files that start with a <b>@format<r> or <b>@prettier<r> comment");
const BYTES_ONLY_FORMAT_FILES_THAT_START_W_2: Bytes = letters("Only format files that start with a @format or @prettier comment");
const PUT_THE_CLOSING: Bytes = letters("Put the closing bracket of a multi-line element at the end of the last line");
const READ_EVERY_FILE: Bytes = letters("Read every file with this parser. Without files, format standard input");

const BYTES_READ_IGNORE_PATTERNS_FROM_THES: Bytes = letters(
  "Read ignore patterns from these files <d>(default: .gitignore, .prettierignore, .git/info/exclude)<r>",
);

const BYTES_READ_IGNORE_PATTERNS_FROM_THES_2: Bytes = letters(
  "Read ignore patterns from these files (default: .gitignore, .prettierignore, .git/info/exclude)",
);

const SHOW_WHICH_FILES: Bytes = letters("Show which files are formatted natively and which packages you can remove");
const SKIP_FILES_THAT: Bytes = letters("Skip files that start with a <b>@noformat<r> or <b>@noprettier<r> comment");
const WARN_INSTEAD_OF: Bytes = letters("Warn instead of failing when the language of a file is not supported");
const WITHOUT_A_CONFIG: Bytes = letters("Without a config file, format like <b>prettier<r> or like <b>oxfmt<r>");

const HELP_TABLE: Lasting<Bytes[]> = [
  letters("check"),
  letters("staged"),
  letters("changed"),
  letters("stdin-filepath"),
  letters("print-width"),
  letters("use-tabs"),
  letters("no-semi"),
  letters("single-quote"),
  letters("init"),
  letters("doctor"),
  letters("no-script"),
];

const OPTIONS: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Use this config file instead of looking for one"),
        letters("Use this config file instead of looking for one"),
        letters("path"),
      ),
      new Names(null, letters("config"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Do not look for a config file"), letters("Do not look for a config file"), NOTHING),
      new Names(null, letters("no-config"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Do not read <b>.editorconfig<r>"), letters("Do not read .editorconfig"), NOTHING),
      new Names(null, letters("no-editorconfig"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Add a <b>[fmt]<r> section to <b>bunfig.toml<r>"), letters("Add a [fmt] section to bunfig.toml"), NOTHING),
      new Names(null, letters("init"), []),
      Values.None,
    ),
  ),
  pinned(new ParamHelp(new ClapHelp(SHOW_WHICH_FILES, SHOW_WHICH_FILES, NOTHING), new Names(null, letters("doctor"), []), Values.None)),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("The line length to wrap at <d>(default: 80)<r>"),
        letters("The line length to wrap at (default: 80)"),
        letters("n"),
      ),
      new Names(null, letters("print-width"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Spaces per indentation level <d>(default: 2)<r>"),
        letters("Spaces per indentation level (default: 2)"),
        letters("n"),
      ),
      new Names(null, letters("tab-width"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Indent with tabs"), letters("Indent with tabs"), NOTHING),
      new Names(null, letters("use-tabs"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Only print semicolons where they are needed"), letters("Only print semicolons where they are needed"), NOTHING),
      new Names(null, letters("no-semi"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Use single quotes"), letters("Use single quotes"), NOTHING),
      new Names(null, letters("single-quote"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Use single quotes in JSX"), letters("Use single quotes in JSX"), NOTHING),
      new Names(null, letters("jsx-single-quote"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(AS_NEEDED_DEFAULT, letters("as-needed (default), consistent, or preserve"), letters("when")),
      new Names(null, letters("quote-props"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("<b>all<r> <d>(default)<r>, <b>es5<r>, or <b>none<r>"),
        letters("all (default), es5, or none"),
        letters("where"),
      ),
      new Names(null, letters("trailing-comma"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("No spaces inside the braces of an object literal"),
        letters("No spaces inside the braces of an object literal"),
        NOTHING,
      ),
      new Names(null, letters("no-bracket-spacing"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(new ClapHelp(PUT_THE_CLOSING, PUT_THE_CLOSING, NOTHING), new Names(null, letters("bracket-same-line"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("<b>always<r> <d>(default)<r> or <b>avoid<r>"), letters("always (default) or avoid"), letters("when")),
      new Names(null, letters("arrow-parens"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("<b>preserve<r> <d>(default)<r> or <b>collapse<r>"), letters("preserve (default) or collapse"), letters("how")),
      new Names(null, letters("object-wrap"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("One attribute per line in HTML, Vue, and JSX"),
        letters("One attribute per line in HTML, Vue, and JSX"),
        NOTHING,
      ),
      new Names(null, letters("single-attribute-per-line"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("<b>css<r> <d>(default)<r>, <b>strict<r>, or <b>ignore<r>"),
        letters("css (default), strict, or ignore"),
        letters("how"),
      ),
      new Names(null, letters("html-whitespace-sensitivity"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Indent the code in the script and style tags of Vue files"),
        letters("Indent the code in the script and style tags of Vue files"),
        NOTHING,
      ),
      new Names(null, letters("vue-indent-script-and-style"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("<b>preserve<r> <d>(default)<r>, <b>always<r>, or <b>never<r>"),
        letters("preserve (default), always, or never"),
        letters("how"),
      ),
      new Names(null, letters("prose-wrap"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("<b>auto<r> <d>(default)<r> or <b>off<r>"), letters("auto (default) or off"), letters("which")),
      new Names(null, letters("embedded-language-formatting"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("<b>lf<r> <d>(default)<r>, <b>crlf<r>, <b>cr<r>, or <b>auto<r>"),
        letters("lf (default), crlf, cr, or auto"),
        letters("which"),
      ),
      new Names(null, letters("end-of-line"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Do not end files with a newline"), letters("Do not end files with a newline"), NOTHING),
      new Names(null, letters("no-insert-final-newline"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Sort and group imports"), letters("Sort and group imports"), NOTHING),
      new Names(null, letters("sort-imports"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Sort Tailwind CSS classes"), letters("Sort Tailwind CSS classes"), NOTHING),
      new Names(null, letters("sort-tailwindcss"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Sort the keys of <b>package.json<r>"), letters("Sort the keys of package.json"), NOTHING),
      new Names(null, letters("sort-package-json"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Format JSDoc comments"), letters("Format JSDoc comments"), NOTHING),
      new Names(null, letters("jsdoc"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_FORMAT_SVELTE_COMPONENTS_D, BYTES_FORMAT_SVELTE_COMPONENTS_DEFA, NOTHING),
      new Names(null, letters("svelte"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Do not format Svelte components"), letters("Do not format Svelte components"), NOTHING),
      new Names(null, letters("no-svelte"), []),
      Values.None,
    ),
  ),
];

const FILES: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(ONLY_FORMAT_FILES_THAT_ARE, ONLY_FORMAT_FILES_THAT_ARE, NOTHING),
      new Names(null, letters("staged"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_ONLY_FORMAT_FILES_THAT_DIFFER_20, BYTES_ONLY_FORMAT_FILES_THAT_DIFFER_2, letters("ref")),
      new Names(null, letters("changed"), []),
      Values.OneOptional,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Format standard input as this file and print the result"),
        letters("Format standard input as this file and print the result"),
        letters("path"),
      ),
      new Names(null, letters("stdin-filepath"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_READ_IGNORE_PATTERNS_FROM_THES, BYTES_READ_IGNORE_PATTERNS_FROM_THES_2, letters("path")),
      new Names(null, letters("ignore-path"), []),
      Values.Many,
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
      new ClapHelp(letters("Format files in <b>node_modules<r> too"), letters("Format files in node_modules too"), NOTHING),
      new Names(null, letters("with-node-modules"), []),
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
      new ClapHelp(letters("Ignore files in an unknown language"), letters("Ignore files in an unknown language"), NOTHING),
      new Names(117, letters("ignore-unknown"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(new ClapHelp(WARN_INSTEAD_OF, WARN_INSTEAD_OF, NOTHING), new Names(null, letters("allow-unsupported"), []), Values.None),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Print the files that would be formatted and exit"),
        letters("Print the files that would be formatted and exit"),
        NOTHING,
      ),
      new Names(null, letters("list-files"), []),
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
      new ClapHelp(
        letters("Do not write. Exit with 1 if a file needs formatting"),
        letters("Do not write. Exit with 1 if a file needs formatting"),
        NOTHING,
      ),
      new Names(99, letters("check"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(DO_NOT_WRITE_PRINT_THE, DO_NOT_WRITE_PRINT_THE, NOTHING),
      new Names(108, letters("list-different"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(SILENT_ERROR_WARN, letters("silent, error, warn, log (default), or debug"), letters("level")),
      new Names(null, letters("log-level"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("With <b>--doctor<r>, print the report as <b>json<r>"),
        letters("With --doctor, print the report as json"),
        letters("name"),
      ),
      new Names(102, letters("format"), []),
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
      new ClapHelp(DO_NOT_WRITE_FAIL_IF, DO_NOT_WRITE_FAIL_IF, NOTHING),
      new Names(null, letters("debug-check"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Run the formatter even if the project has a <b>fmt<r> script"),
        letters("Run the formatter even if the project has a fmt script"),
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
      new ClapHelp(letters("With <b>--help<r>, print every flag"), letters("With --help, print every flag"), NOTHING),
      new Names(null, letters("all"), []),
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

const PRETTIER_COMPAT: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Write the files. This is the default"), letters("Write the files. This is the default"), NOTHING),
      new Names(119, letters("write"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(CLI_OVERRIDE_DEFAULT, letters("cli-override (default), file-override, or prefer-file"), letters("which")),
      new Names(null, letters("config-precedence"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Print the path of the config for a file and exit"),
        letters("Print the path of the config for a file and exit"),
        letters("path"),
      ),
      new Names(null, letters("find-config-path"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(new ClapHelp(READ_EVERY_FILE, READ_EVERY_FILE, letters("name")), new Names(null, letters("parser"), []), Values.One),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Load these plugins"), letters("Load these plugins"), letters("name")),
      new Names(null, letters("plugin"), []),
      Values.Many,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(BYTES_ONLY_FORMAT_FILES_THAT_START_W, BYTES_ONLY_FORMAT_FILES_THAT_START_W_2, NOTHING),
      new Names(null, letters("require-pragma"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(SKIP_FILES_THAT, letters("Skip files that start with a @noformat or @noprettier comment"), NOTHING),
      new Names(null, letters("check-ignore-pragma"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Put a <b>@format<r> comment at the top of formatted files"),
        letters("Put a @format comment at the top of formatted files"),
        NOTHING,
      ),
      new Names(null, letters("insert-pragma"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Only format the statements from this offset on"),
        letters("Only format the statements from this offset on"),
        letters("offset"),
      ),
      new Names(null, letters("range-start"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Only format the statements up to this offset"),
        letters("Only format the statements up to this offset"),
        letters("offset"),
      ),
      new Names(null, letters("range-end"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("For standard input, print on stderr where this offset ends up"),
        letters("For standard input, print on stderr where this offset ends up"),
        letters("offset"),
      ),
      new Names(null, letters("cursor-offset"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(
        letters("Put the question mark of a ternary after the condition"),
        letters("Put the question mark of a ternary after the condition"),
        NOTHING,
      ),
      new Names(null, letters("experimental-ternaries"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("<b>end<r> <d>(default)<r> or <b>start<r>"), letters("end (default) or start"), letters("where")),
      new Names(null, letters("experimental-operator-position"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("The old name of <b>--bracket-same-line<r>"), letters("The old name of --bracket-same-line"), NOTHING),
      new Names(null, letters("jsx-bracket-same-line"), []),
      Values.None,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("No effect. Every run formats every file"), letters("No effect. Every run formats every file"), NOTHING),
      new Names(null, letters("cache"), []),
      Values.None,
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
      new ClapHelp(letters("No effect"), letters("No effect"), NOTHING),
      new Names(null, letters("experimental-cli"), []),
      Values.None,
    ),
  ),
];

const OXFMT_COMPAT: Lasting<Pinned<ParamHelp>[]> = [
  pinned(
    new ParamHelp(
      new ClapHelp(WITHOUT_A_CONFIG, letters("Without a config file, format like prettier or like oxfmt"), letters("which")),
      new Names(null, letters("flavor"), []),
      Values.One,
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
      new ClapHelp(letters("Not supported"), letters("Not supported"), letters("source")),
      new Names(null, letters("migrate"), []),
      Values.One,
    ),
  ),
  pinned(
    new ParamHelp(
      new ClapHelp(letters("Not supported"), letters("Not supported"), NOTHING),
      new Names(null, letters("lsp"), []),
      Values.None,
    ),
  ),
];

/** Flags that `--help` lists in their `--no-..` form. */
const OPPOSITES: Lasting<Pinned<ParamHelp>[]> = [
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("editorconfig"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("semi"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("bracket-spacing"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("error-on-unmatched-pattern"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("insert-final-newline"), []), Values.None)),
  pinned(new ParamHelp(new ClapHelp(NOTHING, NOTHING, NOTHING), new Names(null, letters("script"), []), Values.None)),
];

const PARTS: Lasting<Lasting<Pinned<ParamHelp>[]>[]> = [OPTIONS, FILES, OUTPUT, OTHER, PRETTIER_COMPAT, OXFMT_COMPAT, OPPOSITES];

export const HELP: DriverArgsHelp = new DriverArgsHelp(
  [
    new Group("Options", OPTIONS),
    new Group("Files", FILES),
    new Group("Output", OUTPUT),
    new Group("Other", OTHER),
    new Group("Compatibility with Prettier", PRETTIER_COMPAT),
    new Group("Compatibility with oxfmt", OXFMT_COMPAT),
  ],
  HELP_TABLE,
);

export const PARAMS: Lasting<Pinned<ParamHelp>[]> = paramSlicesConcat_83(PARTS);

/** `--config-precedence` */
export const enum Precedence {
  /** The command line overrides the configuration file. */
  CliOverride,
  FileOverride,
  /** The command line only applies if there's no configuration file. */
  PreferFile,
}

export function logLevelCmp(self: LogLevel, other: LogLevel): int {
  return orderOf(self, other);
}

/** `--log-level` */
export const enum LogLevel {
  Silent,
  Error,
  Warn,
  Log,
  Debug,
}

/** One entry of `[[fmt.overrides]]`. */
export class Override implements Value {
  constructor(
    /** Globs matched against the path relative to where bunfig.toml is. A glob without a slash matches the file name. */
    readonly files: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly excluded: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** Same format as `Options.format`. */
    readonly format: Inline<Pinned<Vec<[Bytes, Pinned<Buf>]>>>,
  ) {}

  moved(): Override {
    return new Override(this.files.moved(), this.excluded.moved(), this.format.moved());
  }

  become(this: Pinned<Override>, other: Override): void {
    this.files.become(other.files);
    this.excluded.become(other.excluded);
    this.format.become(other.format);
  }

  clone(this: Pinned<Override>): Override {
    return new Override(
      vecOf(this.files.all().map(x => pinned(x.clone()))),
      vecOf(this.excluded.all().map(x => pinned(x.clone()))),
      vecOf(this.format.all().map(x => [x[0], pinned(x[1].clone())])),
    );
  }

  static default(): Override {
    "use inline";
    return new Override(new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>(), new Vec<[Bytes, Pinned<Buf>]>());
  }

  /**
   * Drops the options that the command-line flag `name` replaces. A flag that only turns a feature on keeps the
   * override's options for it.
   */
  dropOverridden(this: Pinned<Override>, name: Bytes, value: Bytes): void {
    this.format.retain(it => {
      const parts = splitOnceChar(it[0], ch("."));
      let whole: Bytes;
      let isPart: boolean;
      if (parts !== null) {
        const partsWhole = parts[0];
        whole = partsWhole;
        isPart = true;
      } else {
        whole = it[0];
        isPart = false;
      }
      return !isSame(whole, name) || (isText(value, "true") && (isPart || !isText(it[1].bytes(), "false")));
    });
  }
}

/** The parsed command line. */
export class Options implements Value {
  constructor(
    /** Files, directories and patterns. */
    readonly patterns: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public check_: boolean,
    /**
     * The argument after `-c`, which is `--check` for Prettier and `--config <path>` for oxfmt, and whether `--check`
     * was passed too.
     */
    public afterShortC: [Pinned<Buf>, boolean] | null,
    public listDifferent: boolean,
    public write: boolean,
    /** The mode flags, of which oxfmt accepts only one, once. By long name, in command-line order. */
    readonly modes: Inline<Pinned<Vec<Bytes>>>,
    public stdinFilepath: Pinned<Buf> | null,
    public config: Pinned<Buf> | null,
    /** True if `Options.config` comes from bunfig.toml. */
    public configIsFromBunfig: boolean,
    /** False for `--no-config`. */
    public configLookup: boolean,
    public disableNestedConfig: boolean,
    public editorconfig: boolean,
    public configPrecedence: Precedence,
    /** `null` means `.gitignore` and `.prettierignore`. */
    public ignorePath: Pinned<Vec<Pinned<Buf>>> | null,
    /** Number of leading `ignorePath` entries that come from bunfig.toml. */
    public bunfigIgnorePathCount: usize,
    /** Filled by `Options.loadPipes`. */
    readonly pipes: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    /** Treated as lines of an ignore file in the working directory. */
    readonly ignorePattern: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /**
     * The number of leading entries that came from bunfig.toml. Those are treated as lines of an ignore file in that
     * file's directory.
     */
    public bunfigIgnorePatternCount: usize,
    /** The bunfig that was read, or would have been, relative to the working directory. */
    readonly bunfig: Inline<Pinned<Buf>>,
    /** True if it has a `[fmt]` section, which was read. */
    public hasBunfigSection: boolean,
    /** True if it was passed with `bun --config=<path>`. */
    public isBunfigFromFlag: boolean,
    /** `--staged`, `--changed` */
    public only: Only | null,
    public withNodeModules: boolean,
    public errorOnUnmatchedPattern: boolean,
    /** Silently skip files that have no parser. */
    public ignoreUnknown: boolean,
    /** Files that Prettier or oxfmt would format but this formatter can't aren't an error. */
    public allowUnsupported: boolean,
    /** `Some(true)` for `--flavor oxfmt`, `Some(false)` for `--flavor prettier`. */
    public isLikeOxfmt: boolean | null,
    /** Add `[fmt]` to bunfig.toml. */
    public init: boolean,
    /** Report what a run would do with this config, without formatting. */
    public doctor: boolean,
    /** `-f json` */
    public asJson: boolean,
    public findConfigPath: Pinned<Buf> | null,
    public logLevel: LogLevel,
    /**
     * Prettier's options and Bun's extra features, by their config-file names. Values are JSON text, except that
     * strings have no quotes.
     */
    readonly format: Inline<Pinned<Vec<[Bytes, Pinned<Buf>]>>>,
    /** Only `[fmt]` can set these. */
    readonly overrides: Inline<Pinned<Records<Override>>>,
    readonly plugins: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public color: boolean | null,
    public version: boolean,
    public help: boolean,
    /** With `help`, list every flag. */
    public all: boolean,
    /** `0` means one per core. */
    public threads: usize,
    public timing: boolean,
    public cwd: Pinned<Buf> | null,
    /** Don't write anything. Parse what would be written and compare it with the original. */
    public debugCheck: boolean,
    /** Print the files that would be formatted, without formatting. */
    public listFiles: boolean,
  ) {}

  moved(): Options {
    return new Options(
      this.patterns.moved(),
      this.check_,
      this.afterShortC,
      this.listDifferent,
      this.write,
      this.modes.moved(),
      this.stdinFilepath,
      this.config,
      this.configIsFromBunfig,
      this.configLookup,
      this.disableNestedConfig,
      this.editorconfig,
      this.configPrecedence,
      this.ignorePath,
      this.bunfigIgnorePathCount,
      this.pipes.moved(),
      this.ignorePattern.moved(),
      this.bunfigIgnorePatternCount,
      this.bunfig.moved(),
      this.hasBunfigSection,
      this.isBunfigFromFlag,
      this.only,
      this.withNodeModules,
      this.errorOnUnmatchedPattern,
      this.ignoreUnknown,
      this.allowUnsupported,
      this.isLikeOxfmt,
      this.init,
      this.doctor,
      this.asJson,
      this.findConfigPath,
      this.logLevel,
      this.format.moved(),
      this.overrides.moved(),
      this.plugins.moved(),
      this.color,
      this.version,
      this.help,
      this.all,
      this.threads,
      this.timing,
      this.cwd,
      this.debugCheck,
      this.listFiles,
    );
  }

  clone(this: Pinned<Options>): Options {
    const afterShortC = this.afterShortC;
    const stdinFilepath = this.stdinFilepath;
    const config = this.config;
    const ignorePath = this.ignorePath;
    const only = this.only;
    const configPath = this.findConfigPath;
    const cwd = this.cwd;
    return new Options(
      vecOf(this.patterns.all().map(x => pinned(x.clone()))),
      this.check_,
      afterShortC !== null ? [afterShortC[0].clone(), afterShortC[1]] : null,
      this.listDifferent,
      this.write,
      this.modes.clone(),
      stdinFilepath !== null ? stdinFilepath.clone() : null,
      config !== null ? config.clone() : null,
      this.configIsFromBunfig,
      this.configLookup,
      this.disableNestedConfig,
      this.editorconfig,
      this.configPrecedence,
      ignorePath !== null ? vecOf(ignorePath.all().map(x => pinned(x.clone()))) : null,
      this.bunfigIgnorePathCount,
      vecOf(this.pipes.all().map(x => [pinned(x[0].clone()), pinned(x[1].clone())])),
      vecOf(this.ignorePattern.all().map(x => pinned(x.clone()))),
      this.bunfigIgnorePatternCount,
      this.bunfig.clone(),
      this.hasBunfigSection,
      this.isBunfigFromFlag,
      only !== null ? cloneOnly(only) : null,
      this.withNodeModules,
      this.errorOnUnmatchedPattern,
      this.ignoreUnknown,
      this.allowUnsupported,
      this.isLikeOxfmt,
      this.init,
      this.doctor,
      this.asJson,
      configPath !== null ? configPath.clone() : null,
      this.logLevel,
      vecOf(this.format.all().map(x => [x[0], pinned(x[1].clone())])),
      recordsOver(recordsMade(this.overrides.length, i => pinned(this.overrides.room[i].clone()))),
      vecOf(this.plugins.all().map(x => pinned(x.clone()))),
      this.color,
      this.version,
      this.help,
      this.all,
      this.threads,
      this.timing,
      cwd !== null ? cwd.clone() : null,
      this.debugCheck,
      this.listFiles,
    );
  }

  static default(): Options {
    "use inline";
    return new Options(
      /* patterns */ new Vec<Pinned<Buf>>(),
      /* check_ */ false,
      /* afterShortC */ null,
      /* listDifferent */ false,
      /* write */ false,
      /* modes */ new Vec<Bytes>(),
      /* stdinFilepath */ null,
      /* config */ null,
      /* configIsFromBunfig */ false,
      /* configLookup */ true,
      /* disableNestedConfig */ false,
      /* editorconfig */ true,
      /* configPrecedence */ Precedence.CliOverride,
      /* ignorePath */ null,
      /* bunfigIgnorePathCount */ 0,
      /* pipes */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
      /* ignorePattern */ new Vec<Pinned<Buf>>(),
      /* bunfigIgnorePatternCount */ 0,
      /* bunfig */ Buf.ofText("bunfig.toml"),
      /* hasBunfigSection */ false,
      /* isBunfigFromFlag */ false,
      /* only */ null,
      /* withNodeModules */ false,
      /* errorOnUnmatchedPattern */ true,
      /* ignoreUnknown */ false,
      /* allowUnsupported */ false,
      /* isLikeOxfmt */ null,
      /* init */ false,
      /* doctor */ false,
      /* asJson */ false,
      /* findConfigPath */ null,
      LogLevel.Log,
      /* format */ new Vec<[Bytes, Pinned<Buf>]>(),
      /* overrides */ new Records<Override>(),
      /* plugins */ new Vec<Pinned<Buf>>(),
      /* color */ null,
      /* version */ false,
      /* help */ false,
      /* all */ false,
      /* threads */ 0,
      /* timing */ false,
      /* cwd */ null,
      /* debugCheck */ false,
      /* listFiles */ false,
    );
  }

  /**
   * Applies the flag `name`. `value` is `null` for a flag that doesn't take one. `isOn` is false if it's written
   * `--no-..`.
   */
  set(this: Pinned<Options>, name: Bytes, value: Bytes | null, isOn: boolean): void {
    const text = value ?? NOTHING;
    const option = optionOf(name);
    if (option !== null) {
      // Already on, so keep it. `[fmt]` may have set a table of options for it.
      if (value === null && isOn && this.format.all().some(x => isSame(x[0], option) && !isText(x[1].bytes(), "false"))) return;
      const value2 = value ?? (isOn ? letters("true") : letters("false"));
      this.format.retain(it => !isSame(it[0], option));
      this.format.push([option, Buf.of(value2)]);
      return;
    }
    if (isText(name, "check")) {
      this.check_ = isOn;
    } else if (isText(name, "list-different")) {
      this.listDifferent = isOn;
    } else if (isText(name, "write")) {
      this.write = isOn;
    } else if (isText(name, "stdin-filepath")) {
      this.stdinFilepath = Buf.of(text);
    } else if (isText(name, "config")) {
      // `--no-config`, which negates a flag that takes a value, is handled in `with`.
      this.config = Buf.of(text);
      this.configIsFromBunfig = false;
    } else if (isText(name, "disable-nested-config")) {
      this.disableNestedConfig = isOn;
    } else if (isText(name, "list-files")) {
      this.listFiles = isOn;
    } else if (isText(name, "init")) {
      this.init = isOn;
    } else if (isText(name, "doctor")) {
      this.doctor = isOn;
    } else if (isText(name, "format") && isText(text, "json")) {
      this.asJson = true;
    } else {
      if (isText(name, "format")) {
        error_Unit([letters('--format takes json, not "'), text, letters('"')]);
        return;
      }
      if (isText(name, "flavor")) {
        let isLikeOxfmt: boolean | null;
        if (isText(text, "oxfmt")) {
          isLikeOxfmt = true;
        } else if (isText(text, "prettier")) {
          isLikeOxfmt = false;
        } else {
          error_Unit([INVALID_FLAVOR_VALUE, text, letters('".')]);
          return;
        }
        this.isLikeOxfmt = isLikeOxfmt;
      } else {
        if (isText(name, "migrate") || isText(name, "lsp")) {
          error_Unit([letters("bun fmt does not support --"), name]);
          return;
        }
        if (isText(name, "editorconfig")) {
          this.editorconfig = isOn;
        } else if (isText(name, "config-precedence")) {
          let precedence: Precedence;
          if (isText(text, "cli-override")) {
            precedence = Precedence.CliOverride;
          } else if (isText(text, "file-override")) {
            precedence = Precedence.FileOverride;
          } else if (isText(text, "prefer-file")) {
            precedence = Precedence.PreferFile;
          } else {
            error_Unit([INVALID_CONFIG_PRECEDENCE, text, letters('".')]);
            return;
          }
          this.configPrecedence = precedence;
        } else if (isText(name, "ignore-path")) {
          if (this.ignorePath === null) this.ignorePath = new Vec<Pinned<Buf>>();
          this.ignorePath.push(Buf.of(text));
        } else if (isText(name, "ignore-pattern")) {
          this.ignorePattern.push(Buf.of(text));
        } else if (isText(name, "staged") || isText(name, "changed")) {
          const ref = new Ref<Only | null>(this.only);
          try {
            onlySet(ref, name, value, isOn);
          } finally {
            this.only = ref.value;
          }
        } else if (isText(name, "with-node-modules")) {
          this.withNodeModules = isOn;
        } else if (isText(name, "error-on-unmatched-pattern")) {
          this.errorOnUnmatchedPattern = isOn;
        } else if (isText(name, "ignore-unknown")) {
          this.ignoreUnknown = isOn;
        } else if (isText(name, "allow-unsupported")) {
          this.allowUnsupported = isOn;
        } else if (isText(name, "find-config-path")) {
          this.findConfigPath = Buf.of(text);
        } else if (isText(name, "log-level")) {
          let logLevel: LogLevel;
          if (isText(text, "silent")) {
            logLevel = LogLevel.Silent;
          } else if (isText(text, "error")) {
            logLevel = LogLevel.Error;
          } else if (isText(text, "warn")) {
            logLevel = LogLevel.Warn;
          } else if (isText(text, "log")) {
            logLevel = LogLevel.Log;
          } else if (isText(text, "debug")) {
            logLevel = LogLevel.Debug;
          } else {
            error_Unit([INVALID_LOG_LEVEL, text, letters('".')]);
            return;
          }
          this.logLevel = logLevel;
        } else if (isText(name, "plugin")) {
          this.plugins.push(Buf.of(text));
        } else if (isText(name, "color")) {
          this.color = isOn;
        } else if (isText(name, "version")) {
          this.version = isOn;
        } else if (isText(name, "help")) {
          this.help = isOn;
        } else if (isText(name, "all")) {
          this.all = isOn;
        } else if (isText(name, "help-all")) {
          this.help = isOn;
          this.all = isOn;
        } else if (isText(name, "threads")) {
          const count = parseDecimal<usize>(text, usizeTryFromTryFrom, usizeTryFromWide);
          if (count !== null && count > 0) this.threads = count;
          else error_Unit([letters('--threads takes a number above zero, not "'), text, letters('"')]);
        } else if (isText(name, "timing")) {
          this.timing = isOn;
        } else if (isText(name, "cwd")) {
          this.cwd = Buf.of(text);
        } else if (isText(name, "debug-check")) {
          this.debugCheck = isOn;
        }
      }
    }
  }

  /**
   * True for `bun fmt --parser x` with no paths. Like Prettier, that formats standard input, which then has no file
   * name. An empty `--stdin-filepath` doesn't count as a name either. It must never fall back to the working
   * directory, because one parser would rewrite every file there.
   */
  formatsUnnamedStdin(this: Pinned<Options>): boolean {
    const onlyReports = this.doctor || this.listFiles;
    return (
      this.patterns.length === 0 &&
      (this.stdinFilepath === null || this.stdinFilepath.length === 0) &&
      !onlyReports &&
      this.format.all().some(x => isText(x[0], "parser"))
    );
  }

  /** Same as `--no-config --no-editorconfig`. */
  ignoreConfiguration(this: Pinned<Options>): void {
    "use inline";
    this.configLookup = false;
    this.editorconfig = false;
  }

  /** The same command line as oxfmt would parse it, if that's different. */
  reparsedForOxfmt(this: Pinned<Options>): Pinned<Options> | null {
    const afterShortC = this.afterShortC;
    if (afterShortC === null) return null;
    const [path, checks] = afterShortC;
    const options = pinned(this.clone());
    const all = options.patterns.all();
    const at = positionFrom(0, all.length, i => isSame(all[i].bytes(), path.bytes()));
    if (at === null) return null;
    options.config = options.patterns.remove(at);
    options.configIsFromBunfig = false;
    options.check_ = checks;
    return options;
  }

  /** The tool's own error message if it rejects this combination of mode flags. */
  modeConflictError(this: Pinned<Options>, isOxfmt: boolean): Pinned<Buf> | null {
    if (!isOxfmt)
      return this.check_ && this.listDifferent
        ? Buf.ofText("Cannot use --check and --list-different together.")
        : this.write && this.debugCheck
          ? Buf.ofText("Cannot use --write and --debug-check together.")
          : null;
    // oxfmt stops at the second one, whatever follows.
    if (this.modes.length < 2) return this.write && this.debugCheck ? Buf.ofText("Cannot use --write and --debug-check together.") : null;
    const first = this.modes.room[0];
    const second = this.modes.room[1];
    const same = isSame(first, second);
    return same
      ? concat(letters("argument `--"), second, letters("` cannot be used multiple times in this context"))
      : concat(letters("`--"), second, letters("` cannot be used at the same time as `--"), first, letters("`"));
  }

  /** `args` is everything after `format` on the command line. */
  static parse(args: Lasting<Bytes[]>): Options {
    return Options.default().with(args);
  }

  /**
   * `self` has the options parsed from the bunfig at `path`, which is relative to the working directory. Paths in it
   * are relative to `Options.bunfigBaseDirectory`. `isNamed` becomes `Options.isBunfigFromFlag`.
   */
  fromBunfigAt(this: Pinned<Options>, path: Bytes, isNamed: boolean): Options {
    this.bunfig.become(fromNative(path));
    this.hasBunfigSection = true;
    this.isBunfigFromFlag = isNamed;
    this.configIsFromBunfig = this.config !== null;
    const ignorePath = this.ignorePath;
    this.bunfigIgnorePathCount = ignorePath !== null ? ignorePath.length : 0;
    this.bunfigIgnorePatternCount = this.ignorePattern.length;
    const directory = pinned(Buf.of(dirname(this.bunfig.bytes())));
    if (!isText(directory.bytes(), ".") && !isNamed) {
      const ignorePath = this.ignorePath;
      const count = bitOf(ignorePath !== null);
      const config = this.config;
      const count2 = bitOf(config !== null);
      for (let i = 0; i < count2; i++) {
        const it = config!;
        const portable = pinned(fromNative(it.bytes()));
        if (!isAbsolute(portable.bytes())) it.become(joinNormalized(directory.bytes(), portable.bytes()));
      }
      for (let i = 0; i < count; i++) {
        for (const it of ignorePath!.all()) {
          const portable = pinned(fromNative(it.bytes()));
          if (!isAbsolute(portable.bytes())) it.become(joinNormalized(directory.bytes(), portable.bytes()));
        }
      }
    }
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
    const ignorePath = this.ignorePath;
    const all: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = ignorePath !== null ? [ignorePath] : [];
    let count = 0;
    for (const part of all) {
      for (const item of part.all()) {
        if (!(count++ >= this.bunfigIgnorePathCount)) continue;
        named.push(item.clone());
      }
    }
    namedPipesLoad(this.pipes, cwd, named.all());
  }

  /** The bunfig.toml in a parent of the working directory, if its `[fmt]` section was read. */
  bunfigAbove(this: Pinned<Options>): Bytes | null {
    "use inline";
    const isAbove = !isText(dirname(this.bunfig.bytes()), ".") && !this.isBunfigFromFlag;
    return isAbove && this.hasBunfigSection ? this.bunfig.bytes() : null;
  }

  /**
   * The directory that paths and patterns in bunfig.toml are relative to, which is the file's directory. A file
   * passed with `--config` can live anywhere, so then it's the working directory.
   */
  bunfigBaseDirectory(this: Pinned<Options>, cwd: Bytes): Buf {
    if (this.isBunfigFromFlag) return Buf.of(cwd);
    return Buf.of(dirname(resolve(cwd, this.bunfig.bytes()).bytes()));
  }

  /**
   * Like `Options.parse`, but flags that aren't passed keep their value from `defaults`, which come from
   * `format`.
   */
  static parseWithDefaults(defaults: Pinned<Options>, args: Lasting<Bytes[]>): Options {
    const fromArgs = pinned(Options.parse(args));
    // `--config` and `--no-config` are rejected together. Either one replaces the default.
    if (fromArgs.config !== null || !fromArgs.configLookup) {
      defaults.config = null as Pinned<Buf> | null;
      defaults.configLookup = true;
    }
    const all = fromArgs.format.all();
    for (const [name, value] of all) {
      for (const override of defaults.overrides.all()) override.dropOverridden(name, value.bytes());
    }
    return defaults.with(args);
  }

  with(this: Pinned<Options>, args: Lasting<Bytes[]>): Options {
    // `-c` is `--check` for Prettier and `--config` for oxfmt, which takes `-c=path`.
    const rewritten = pinned(new Vec<Pinned<Buf>>());
    for (const arg of args) {
      // The only flag that takes a value and can be negated.
      const isNoConfig = isText(arg, "--no-config");
      this.configLookup &&= !isNoConfig;
      if (isNoConfig) continue;
      const path = stripPrefix(arg, "-c=");
      rewritten.push(
        path !== null ? concat(letters("--config="), path) : path === null && isText(arg, "-V") ? Buf.ofText("--version") : Buf.of(arg),
      );
    }
    const bufs = rewritten.all();
    const args2 = pinned(new Vec<Bytes>());
    args2.reserve(bufs.length);
    for (const buf of bufs) args2.push(buf.bytes());
    const bytess = args2.all();
    const at = positionFrom(0, bytess.length, i => isText(bytess[i], "-c"));
    if (at !== null) {
      const at2 = at + 1;
      if (at2 < args2.length && !startsWithText(args2.room[at2], "-")) {
        this.afterShortC = [Buf.of(args2.room[at2]), args2.all().some(other => isText(other, "--check"))];
      }
    }
    const bytess2 = args2.all();
    const vec = pinned(new Vec<Bytes>());
    let count = 0;
    for (const item of bytess2) {
      if (isText(item, "--")) break;
      const i = count++;
      let bytes: Bytes | null;
      done: {
        if (isText(item, "-c")) {
          const at = i + 1;
          if (at < args2.length && !startsWithText(args2.room[at], "-")) {
            // `--config` for oxfmt.
            bytes = null;
            break done;
          }
        }
        if (isText(item, "--check") || isText(item, "-c")) bytes = letters("check");
        else if (isText(item, "--list-different") || isText(item, "-l")) bytes = letters("list-different");
        else if (isText(item, "--write") || isText(item, "-w")) bytes = letters("write");
        else if (isText(item, "--init")) bytes = letters("init");
        else if (isText(item, "--stdin-filepath")) bytes = letters("stdin-filepath");
        else if (startsWithText(item, "--stdin-filepath=")) bytes = letters("stdin-filepath");
        else bytes = null;
      }
      if (bytes === null) continue;
      vec.push(bytes);
    }
    this.modes.become(vec);
    parse(PARAMS, args2.all(), argument => {
      "use noinline";
      if (argument.kind === ArgumentKind.Flag) {
        this.set(argument.name, argument.value, argument.isOn);
        return;
      }
      const pattern = argument.value;
      this.patterns.push(Buf.of(pattern));
    });
    if (this.all && !this.help) return error<Options>([letters("--all has no effect without --help")]);
    return this.moved();
  }
}

/** The config-file name of the option that a flag sets. */
export function optionOf(flag: Bytes): Bytes | null {
  if (isText(flag, "print-width")) return letters("printWidth");
  if (isText(flag, "tab-width")) return letters("tabWidth");
  if (isText(flag, "use-tabs")) return letters("useTabs");
  if (isText(flag, "semi")) return letters("semi");
  if (isText(flag, "single-quote")) return letters("singleQuote");
  if (isText(flag, "jsx-single-quote")) return letters("jsxSingleQuote");
  if (isText(flag, "quote-props")) return letters("quoteProps");
  if (isText(flag, "trailing-comma")) return letters("trailingComma");
  if (isText(flag, "bracket-spacing")) return letters("bracketSpacing");
  if (isText(flag, "bracket-same-line")) return letters("bracketSameLine");
  if (isText(flag, "arrow-parens")) return letters("arrowParens");
  if (isText(flag, "object-wrap")) return letters("objectWrap");
  if (isText(flag, "single-attribute-per-line")) return letters("singleAttributePerLine");
  if (isText(flag, "end-of-line")) return letters("endOfLine");
  if (isText(flag, "experimental-ternaries")) return letters("experimentalTernaries");
  if (isText(flag, "experimental-operator-position")) return letters("experimentalOperatorPosition");
  if (isText(flag, "embedded-language-formatting")) return letters("embeddedLanguageFormatting");
  if (isText(flag, "prose-wrap")) return letters("proseWrap");
  if (isText(flag, "html-whitespace-sensitivity")) return letters("htmlWhitespaceSensitivity");
  if (isText(flag, "vue-indent-script-and-style")) return letters("vueIndentScriptAndStyle");
  if (isText(flag, "require-pragma")) return letters("requirePragma");
  if (isText(flag, "insert-pragma")) return letters("insertPragma");
  if (isText(flag, "check-ignore-pragma")) return letters("checkIgnorePragma");
  if (isText(flag, "parser")) return letters("parser");
  if (isText(flag, "cursor-offset")) return letters("cursorOffset");
  if (isText(flag, "range-start")) return letters("rangeStart");
  if (isText(flag, "range-end")) return letters("rangeEnd");
  if (isText(flag, "jsx-bracket-same-line")) return letters("jsxBracketSameLine");
  if (isText(flag, "sort-imports")) return letters("sortImports");
  if (isText(flag, "sort-tailwindcss")) return letters("sortTailwindcss");
  if (isText(flag, "sort-package-json")) return letters("sortPackageJson");
  if (isText(flag, "jsdoc")) return letters("jsdoc");
  if (isText(flag, "svelte")) return letters("svelte");
  if (isText(flag, "insert-final-newline")) return letters("insertFinalNewline");
  return null;
}
