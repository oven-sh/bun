"use dough";
import { getenv, isPreserved } from "dough";
import { isMainThread } from "node:worker_threads";
import type { JS, NativeFunction, Realm } from "./index.ts";

/** An image of the process is being made, before the instruction `last`. The argument `word` names the program. `terminals`: see the nucleus. See image.ts. */
export const imaging = { isOn: isPreserved() && isMainThread && getenv("DOUGH_STOP") !== "itself", isByThisUser: true, isHostOnly: false, elsewhere: null as Realm | null, step: 1 as u32, word: 0 as u32, terminals: 0 as u32, last: (isPreserved() ? Number(getenv("DOUGH_STOP")) : 0) >>> 0 };

/** It stops before the command is looked at. */
export const isForAll = imaging.isOn && imaging.last === 1;

/** Modules that have been loaded for all programs count on their absence. */
export const RARE = "NODE_DEBUG NODE_USE_ENV_PROXY".split(" ");

/** No module of the host looks for these while it is loaded. */
const PLAIN_FLAGS = ("-e --eval -p --print -r --require --import --preload -b --bun --smol --hot --watch --silent --env-file --no-env-file --conditions --no-install -i --install --expose-gc " +
  "--no-warnings --trace-warnings --trace-deprecation --throw-deprecation --disable-warning --unhandled-rejections --max-old-space-size --enable-source-maps --title --console-depth --no-addons --no-orphans --config -c --cwd " +
  "--no-deprecation --expose-internals --expose_gc --allow-natives-syntax --max_old_space_size --max-semi-space-size --stack-size --trace-uncaught --no-node-snapshot " +
  "--dns-result-order --max-http-header-size --user-agent --use-system-ca --use-openssl-ca --use-bundled-ca --fetch-preconnect --sql-preconnect --redis-preconnect --no-ffi-cc --redirect-warnings " +
  "--cron-title --cron-period --preserve-symlinks --preserve-symlinks-main --origin").split(" ");
const PLAIN_BEGINNINGS = ["--experimental-", "--no-experimental-", "--harmony"];

export function arePlain(flags: string[]): boolean {
  return flags.map(flag => flag.split("=")[0]).every(name => !name.startsWith("-") || PLAIN_FLAGS.includes(name) || FOR_OTHERS.includes(name) || PLAIN_BEGINNINGS.some(it => name.startsWith(it)));
}

export function areForOthers(flags: string[]): boolean {
  return flags.every(flag => !flag.startsWith("-") || FOR_OTHERS.includes(flag.split("=")[0]));
}

/** For the command line, the resolver, the transpiler and the test runner */
const FOR_OTHERS = ("- -v --version --revision -h --help -F --filter --if-present --shell --elide-lines --workspaces --parallel --sequential -d --define -l --loader --tsconfig-override --drop " +
  "--jsx-factory --jsx-fragment --jsx-import-source --jsx-runtime --main-fields --extension-order --prefer-offline --prefer-latest --port --unseen --usual-port --usual-origin --verbose-fetch --no-clear-screen --feature --no-macros " +
  "--check --watch-kill-signal --jsx-side-effects --ignore-dce-annotations --no-exit-on-error --all --timeout -u --update-snapshots --rerun-each --retry --todo --only --pass-with-no-tests --concurrent " +
  "--randomize --seed --bail -t --test-name-pattern --reporter --reporter-outfile --reporter-junit-suites --dots --only-failures --max-concurrency --path-ignore-patterns --changed --parallel-delay " +
  "--files-from --shard --timings --update-timings --isolate --no-isolate --test-worker --coverage --coverage-dir --coverage-reporter --environment --globals").split(" ");
const WITH_A_WORD = "-e --eval -p --print -r --require --import --preload --env-file --conditions --title --cwd -F --filter -d --define -l --loader --drop --port --feature --user-agent --fetch-preconnect".split(" ");

/** As far as a look tells. Once the command has been read in earnest, it can be too late to start afresh. */
export function beginsPlainly(words: string[]): boolean {
  const end = words.findIndex((word, i) => !word.startsWith("-") && word !== "run" && (i === 0 || !WITH_A_WORD.includes(words[i - 1])));
  return arePlain(words.slice(0, end < 0 ? words.length : end));
}

/** All that have been made meanwhile */
export const natives: NativeFunction[] = [];

/** Native code reads those at these places. -1: all */
export const shownVariables = new Map<Fixed<JS>, int[]>();

export function showVariable(vars: Fixed<JS>, index: int): void {
  if (!shownVariables.has(vars)) shownVariables.set(vars, []);
  shownVariables.get(vars)!.push(index);
}

/** Of the host. True: what it goes by is not in its arguments, and it says so itself. */
export const permitted = new Map<JS, boolean>();
/** Functions of the host do not look at these, though they are called as their methods. */
export const ignored = new Set<JS>();
/** Of the host. They look at nothing after what they call. */
export const patient = new Set<JS>();
/** Of the host, by name: they come to the same whatever the command, the thread and the system are. */
export const goodForAll = new Set<string>();
