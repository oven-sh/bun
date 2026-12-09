"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { Vec } from "../../../rust/vec.ts";
import { ch } from "dough";

/**
 * JSON: `[the plugin's location, its index among the plugins, the number of its first rule]`. The last two are
 * `null` for a plugin that's loaded for the first time. The result is JSON that describes the plugin's contents.
 */
export const LOAD: u32 = 1;

/**
 * A file to lint. See `lint` in `worker/main.js`. The result is a JSON list of the indices of the variables that
 * rules marked as used, or empty if there are none. The reports arrive before that, through
 * `REPORTS`.
 */
export const LINT: u32 = 2;

/**
 * JSON: `[id, settings, sources]`. These are a file's settings, where `settings.settings` has to be taken from the
 * objects `sources` of a config file.
 */
export const LOAD_SETTINGS: u32 = 3;

export const DONE: u8 = ch("0");

/**
 * Followed by text for `LOAD`, and by the JSON `[rule, message, line]` for
 * `LINT`.
 */
export const FAILED: u8 = ch("1");

/** JSON: the indices of the plugins that have to be loaded before the file can be linted. */
export const NEEDS_PLUGINS: u8 = ch("2");

/**
 * The file's settings have to be loaded before it can be linted. See
 * `LOAD_SETTINGS`.
 */
export const NEEDS_SETTINGS: u8 = ch("6");

/** JSON: see `writeStart` in `schema.rs`. A realm requests it once. */
export const START: u32 = 1;

/** JSON: `{ settings, languageOptions, globals }` for the file. */
export const SETTINGS: u32 = 2;

/**
 * JSON: `[rule, options, id, location, plugin]` for the rule at a given index among the rules that run on the
 * file.
 */
export const CONFIGURED: u32 = 3;

/**
 * Takes a JSON list of selector strings. Returns JSON with each selector's number, or the message of the error
 * that ESLint throws.
 */
export const SELECTORS: u32 = 4;

/** The tokens, the comments, and the values of tokens that espree decodes. See `tokens.rs` for the layout. */
export const TOKENS: u32 = 7;

/** Only the comments, which doesn't require scanning the file. */
export const COMMENTS: u32 = 8;

/** Only valid after `LISTEN`. */
export const SCOPES: u32 = 9;

/**
 * A notification, not a request. Takes the JSON `[modules, bytes, milliseconds]`: what was loaded since the last
 * notification, if that's being measured.
 */
export const LOADED: u32 = 10;

/**
 * The code paths, their segments and the events. Only valid after `LISTEN`. See `code_path/estree.rs` for the
 * layout.
 */
export const CODE_PATHS: u32 = 11;

/** A notification, not a request. Takes the file's reports so far. See `reports.rs`. */
export const REPORTS: u32 = 12;

/** The comments that configure ESLint. See `directives.rs`. */
export const CONFIG_COMMENTS: u32 = 13;

/**
 * Takes words: the flags below, then a kind and a number for each group of listeners. Returns the size of the
 * calls in words and of the tree in bytes, then the calls as `calls.rs` describes them, then the tree. The kinds
 * are 0 for entering a type, 1 for leaving it, 2 for a selector and 3 for a code path analysis event.
 */
export const LISTEN: u32 = 14;

/** The program doesn't have the tree yet. Send it if there are calls. */
export const LACKS_TREE: u32 = 1;

/** Send the tree in any case. */
export const WANTS_TREE: u32 = 2;

/** Include every code path analysis event in the calls, even those without a listener. */
export const WANTS_ALL_EVENTS: u32 = 4;

/** The properties that each node type has. See `layouts.rs`. A realm requests it once. */
export const LAYOUTS: u32 = 15;

/**
 * The variables that TypeScript's libraries define for the file, in typescript-eslint's order. Words: one more
 * than the highest name number, the variable count, then for each variable its name number `<< 2`, plus 1 if it's
 * a type and 2 if it's a value.
 */
export const LIB_VARIABLES: u32 = 16;

/** The name whose number is given in the details, as one word. */
export const LIB_NAME: u32 = 17;

/** The `LIB_VARIABLES` word for the name given in the details. Empty if the libraries don't define it. */
export const LIB_VARIABLE: u32 = 18;

/** A text that the realm prints for the first time. The answer is `1` if another realm has printed it. */
export const PRINTED: u32 = 19;

/**
 * Appends `list` to `lists`, prefixed with its length, and returns its offset. The empty list is at offset 0, so
 * `lists` has to start with a 0.
 */
export function pushList(lists: Pinned<Vec<u32>>, list: Lasting<u32[]>): u32 {
  "use inline";
  if (list.length === 0) return 0;
  const at = lists.length;
  lists.push(list.length);
  lists.add(list);
  return at;
}

export function wireWords(out: Pinned<Buf>, words: Lasting<u32[]>): void {
  "use inline";
  out.reserve(words.length * 4);
  for (const word of words) out.add32(word);
}
