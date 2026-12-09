"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { i64, letters } from "dough";
import { TerminalHyperlink } from "../../../bun-core/fmt.ts";
import { writeAgent as formatExcerptWriteAgent, writeGithub, writePretty } from "./excerpt.ts";
import { write as formatGithubWrite } from "./github.ts";
import { writeResults, writeWithMetadata } from "./json.ts";
import type { Run } from "./oxlint.ts";
import { writeGitlab, writeSarif } from "./oxlint-gitlab-sarif.ts";
import { writeAgent as formatOxlintJsonAgentWriteAgent, writeJson } from "./oxlint-json-agent.ts";
import { write as formatStylishWrite, writeAsOxlint as formatStylishWriteAsOxlint } from "./stylish.ts";
import { writeDefault } from "./summary.ts";
import { write as formatUnixWrite, writeAsOxlint as formatUnixWriteAsOxlint } from "./unix.ts";
import { writeCheckstyle, writeJunit } from "./xml.ts";
import type { Counts, FileResult } from "../results.ts";
import type { Pool } from "../run.ts";
import { type LintMessage, type RuleId, ruleIdDocsUrl } from "../../linter/message.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";

/** `--format` */
export const enum Format {
  Stylish,
  Json,
  JsonWithMetadata,
  Unix,
  /** Shows the code around each problem, like `bun check`'s errors in a terminal. */
  Pretty,
  /** The same in tags, for a language model. */
  Agent,
  /** GitHub Actions workflow commands. */
  Github,
  /** oxlint's `default`: `pretty`, followed by everything else oxlint prints. */
  OxlintDefault,
  /** oxlint's format of the same name, byte for byte. */
  OxlintStylish,
  OxlintJson,
  OxlintUnix,
  OxlintAgent,
  OxlintGithub,
  /** These four are the same with every config. */
  Checkstyle,
  Junit,
  Gitlab,
  Sarif,
}

const FORMAT_NAMES: string = "stylish, pretty, json, json-with-metadata, unix, github, agent, checkstyle, junit, gitlab, sarif";

/** The error for the unknown format `name`. */
export function formatUnknownFormatError(name: Bytes): Buf {
  "use inline";
  return concat(letters('Unknown format "'), name, letters('"\n  Available formats: '), bytesNear(FORMAT_NAMES));
}

/** With `isOxlint`, the config is oxlint's, so the names mean oxlint's formats. */
export function formatByName(name: Bytes, isOxlint: boolean): Format | null {
  if (isText(name, "json-with-metadata")) return Format.JsonWithMetadata;
  if ((isText(name, "default") || isText(name, "pretty")) && isOxlint) return Format.OxlintDefault;
  if (isText(name, "stylish") && isOxlint) return Format.OxlintStylish;
  if (isText(name, "json") && isOxlint) return Format.OxlintJson;
  if (isText(name, "unix") && isOxlint) return Format.OxlintUnix;
  if (isText(name, "agent") && isOxlint) return Format.OxlintAgent;
  if (isText(name, "github") && isOxlint) return Format.OxlintGithub;
  if (isText(name, "default") || isText(name, "pretty")) return Format.Pretty;
  if (isText(name, "stylish")) return Format.Stylish;
  if (isText(name, "json")) return Format.Json;
  if (isText(name, "unix")) return Format.Unix;
  if (isText(name, "agent")) return Format.Agent;
  if (isText(name, "github")) return Format.Github;
  if (isText(name, "checkstyle")) return Format.Checkstyle;
  if (isText(name, "junit")) return Format.Junit;
  if (isText(name, "gitlab")) return Format.Gitlab;
  if (isText(name, "sarif")) return Format.Sarif;
  return null;
}

/** True if the output is oxlint's entire standard output, including the final newline if there is one. */
export function formatIsOxlintOutput(self: Format): boolean {
  switch (self) {
    case Format.OxlintDefault:
    case Format.OxlintStylish:
    case Format.OxlintJson:
    case Format.OxlintUnix:
    case Format.OxlintAgent:
    case Format.OxlintGithub:
    case Format.Checkstyle:
    case Format.Junit:
    case Format.Gitlab:
    case Format.Sarif:
      return true;
    default:
      return false;
  }
}

/** True if it's meant for people and isn't parsed by tools. */
export function formatIsHumanReadable(self: Format): boolean {
  "use inline";
  if (self === Format.Pretty || self === Format.Stylish || self === Format.OxlintDefault || self === Format.OxlintStylish) return true;
  return false;
}

/** True if it reads `FileResult.text`. oxlint's formats print byte offsets, which the messages don't have. */
export function formatReadsText(self: Format): boolean {
  "use inline";
  return (
    formatIsOxlintOutput(self) ||
    self === Format.Json ||
    self === Format.JsonWithMetadata ||
    self === Format.Pretty ||
    self === Format.Agent
  );
}

/** True if it prints [`LintMessage.suppressions`](bun_lint::linter::LintMessage::suppressions). */
export function formatReadsSuppressions(self: Format): boolean {
  "use inline";
  if (self === Format.Json || self === Format.JsonWithMetadata) return true;
  return false;
}

/** True if it prints [`LintMessage.help`](bun_lint::linter::LintMessage::help). */
export function formatReadsHelp(self: Format): boolean {
  "use inline";
  switch (self) {
    case Format.Pretty:
    case Format.Agent:
    case Format.OxlintDefault:
    case Format.OxlintJson:
    case Format.OxlintAgent:
      return true;
    default:
      return false;
  }
}

/** True if, when there are many problems, it prints only some of them in full unless `--all` is passed. */
export function formatGroups(self: Format): boolean {
  "use inline";
  if (self === Format.Pretty || self === Format.Agent || self === Format.OxlintDefault) return true;
  return false;
}

/** True if it prints fixes or suggestions. */
export function formatReadsFixTexts(self: Format): boolean {
  "use inline";
  if (self === Format.Json || self === Format.JsonWithMetadata) return true;
  return false;
}

/** True if it prints fixes or suggestions, or counts what can be fixed. */
export function formatReadsFixes(self: Format): boolean {
  "use inline";
  switch (self) {
    case Format.Stylish:
    case Format.Pretty:
    case Format.Json:
    case Format.JsonWithMetadata:
    case Format.Agent:
      return true;
    default:
      return false;
  }
}

/** ESLint's `ResultsMeta`, plus whatever else a format needs. */
export class Meta implements Value {
  constructor(
    /** Set if the messages don't have their help text yet. Never with `showsAll`. */
    readonly help: ((a: Pinned<FileResult>, b: Lasting<RuleId[]>) => Pinned<Vec<Pinned<LintMessage>>>) | null,
    readonly cwd: Bytes,
    readonly color: boolean,
    /** Rule names are hyperlinks to their docs pages. On when the report goes to a terminal with colors. */
    readonly links: boolean,
    /** Width in columns of the terminal the report goes to. 0 if it doesn't go to a terminal. */
    readonly width: usize,
    /** `--color`, `--no-color` */
    readonly colorOption: boolean | null,
    /** `maxWarnings` and `foundWarnings`, if the limit is exceeded. */
    readonly maxWarningsExceeded: [i64, usize] | null,
    /** The totals, including what `--quiet` and `--silent` hide. */
    readonly found: Inline<Pinned<Counts>>,
    /** How many files `--fix` wrote. */
    readonly fixed: usize,
    /** Set if this run wrote `oxlint-suppressions.json`. `Some(true)` if the file already existed. */
    readonly updatedSuppressions: boolean | null,
    /** `--all`: don't group identical problems. */
    readonly showsAll: boolean,
    /** Also print the `github` format, because this runs in GitHub Actions. */
    readonly githubAnnotations: boolean,
    readonly run: Run,
    /** The config is oxlint's, so the output names oxlint as the tool. */
    readonly isOxlint: boolean,
    /** No ESLint or oxlint config applies. */
    readonly isNative: boolean,
    readonly pool: Pool,
    /** Bun's version. */
    readonly version: Bytes,
  ) {}
}

/**
 * The line and column of `message` for a format that ESLint doesn't have. `isOxlint` is `Meta.isOxlint`. With it,
 * a report at line 0 has no location.
 */
export function displayPosition(message: Pinned<LintMessage>, isOxlint: boolean): [u32, u32] {
  "use inline";
  if (isOxlint) return [message.line, message.column];
  return message.lineAndColumn();
}

/**
 * Wraps `name`, which is a format's name for the rule behind `message`, in a hyperlink to the rule's docs page. `null` if
 * `Meta.links` is off or the rule has no page.
 */
export function link(name: Bytes, message: Pinned<LintMessage>, meta: Pinned<Meta>): Pinned<Buf> | null {
  const ruleId2 = message.ruleId;
  if (!(ruleId2 !== null && meta.links)) return null;
  const url = ruleIdDocsUrl(ruleId2);
  if (url === null) return null;
  return Buf.ofText(displayed(TerminalHyperlink.new(url.bytes(), name, true)));
}

/** Same as `link`, but falls back to plain `name`. */
export function linked(name: Bytes, message: Pinned<LintMessage>, meta: Pinned<Meta>): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  const buf = link(name, message, meta);
  return buf !== null ? { kind: CowKind.Owned, value: buf } : { kind: CowKind.Borrowed, value: name };
}

/** Returns what ESLint's formatter of that name returns for `results`, which are sorted by path, or what oxlint prints. */
export function formatFormat(format: Format, results: Lasting<FileResult[]>, meta: Pinned<Meta>): Buf {
  const out = pinned(new Buf());
  switch (format) {
    case Format.Stylish:
      formatStylishWrite(out, results, meta);
      break;
    case Format.Json:
      writeResults(out, results, meta);
      break;
    case Format.JsonWithMetadata:
      writeWithMetadata(out, results, meta);
      break;
    case Format.Unix:
      formatUnixWrite(out, results);
      break;
    case Format.Pretty:
      writePretty(out, results, meta);
      break;
    case Format.Agent:
      formatExcerptWriteAgent(out, results, meta);
      break;
    case Format.Github:
      writeGithub(out, results, meta);
      break;
    case Format.OxlintDefault:
      writeDefault(out, results, meta);
      break;
    case Format.OxlintStylish:
      formatStylishWriteAsOxlint(out, results, meta);
      break;
    case Format.OxlintJson:
      writeJson(out, results, meta);
      break;
    case Format.OxlintUnix:
      formatUnixWriteAsOxlint(out, results, meta);
      break;
    case Format.OxlintAgent:
      formatOxlintJsonAgentWriteAgent(out, results, meta);
      break;
    case Format.OxlintGithub:
      formatGithubWrite(out, results, meta);
      break;
    case Format.Checkstyle:
      writeCheckstyle(out, results, meta);
      break;
    case Format.Junit:
      writeJunit(out, results, meta);
      break;
    case Format.Gitlab:
      writeGitlab(out, results, meta);
      break;
    default:
      writeSarif(out, results, meta);
      break;
  }
  return out.moved();
}

/**
 * Returns the extra output for GitHub Actions: a workflow command for each problem, or nothing. `reportIsElsewhere`
 * means the report itself doesn't go to standard output, where these commands go.
 */
export function annotations(format: Format, results: Lasting<FileResult[]>, meta: Pinned<Meta>, reportIsElsewhere: boolean): Buf {
  const out = pinned(new Buf());
  // Never mixed into output that a program parses, and never printed twice.
  const isAllowedHere = format === Format.Stylish || format === Format.Pretty || (format !== Format.Github && reportIsElsewhere);
  if (meta.githubAnnotations && isAllowedHere && results.some(x => x.messages.length !== 0)) writeGithub(out, results, meta);
  return out.moved();
}
