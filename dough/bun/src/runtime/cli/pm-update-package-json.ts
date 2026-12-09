"use on demand";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, only, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { DependenciesScanner, type DependenciesScannerResult, OnDependenciesAnalyze } from "../../bundler/bundle-v2.ts";
import { ThrownInstallErrorError } from "../../install/error.ts";
import type { Subcommand } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import { updatePackageJsonAndInstallAndCli } from "../../install/package-manager/update-package-jsonand-install.ts";
import { exit } from "../../model/core.ts";
import type { ContextData } from "../../options-types/context.ts";
import { buildCommandExec } from "./build-command.ts";
import { installCommandHandleError } from "./install-command.ts";
import {
  ThrownRuntimeErrorError,
  errorFromInstallErrorError,
  via_bundlerErrorErrorFromRuntimeErrorError_ThrownRuntimeErrorError,
} from "../error.ts";

class AnalyzeDependenciesAndInstallAnalyzerAsOnDependenciesAnalyze extends OnDependenciesAnalyze {
  constructor(readonly it: Pinned<Analyzer>) {
    super();
  }

  onAnalyze(a: Pinned<DependenciesScannerResult>): void {
    this.it.onAnalyze(a);
  }
}

export function updatePackageJsonAndInstallCatchError(ctx: ContextData, subcommand: Subcommand): void {
  "use inline";
  try {
    updatePackageJsonAndInstall(ctx, subcommand);
  } catch (e) {
    if (!(e instanceof ThrownRuntimeErrorError)) throw e;
    installCommandHandleError(e.error);
  }
}

function updatePackageJsonAndInstall(ctx: ContextData, subcommand: Subcommand): void {
  const cli = CommandLineArguments.parse(subcommand);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  if (cli.analyze) {
    analyzeDependenciesAndInstall(ctx, cli, letters("add"), (ctx2, cli2) => {
      const result = updatePackageJsonAndInstallAndCli(ctx2, subcommand, cli2);
      let e: ThrownInstallErrorError;
      if (result instanceof ThrownInstallErrorError) {
        e = result;
        throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
      }
    });
    return;
  }
  const result = updatePackageJsonAndInstallAndCli(ctx, subcommand, cli);
  let e2: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e2 = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
  }
}

/**
 * For `--analyze`. Bundles the source files, then installs what they import as if it had been
 * typed on the command line.
 */
export function analyzeDependenciesAndInstall(
  ctx: ContextData,
  cli: Pinned<CommandLineArguments>,
  verb: Bytes,
  install: (a: ContextData, b: Pinned<CommandLineArguments>) => void,
): void {
  // Raw pointers, because `BuildCommand.exec` holds the same `ContextData` across the callback.
  const all = cli.positionals;
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(Math.max(all.length - 1, 0));
  for (let i = 1; i < all.length; i++) vec.push(kept(all[i]));
  const entryPoints = vec.all();
  const ctxPtr: ContextData | null = ctx;
  const analyzer: Gc<Ref<Pinned<Analyzer>>> = new Ref<Pinned<Analyzer>>(new Analyzer(ctxPtr, cli, verb, install));
  const fetcher = pinned(
    new DependenciesScanner(new AnalyzeDependenciesAndInstallAnalyzerAsOnDependenciesAnalyze(analyzer.value), entryPoints),
  );
  buildCommandExec(ctxPtr, fetcher);
}

class Analyzer implements Value {
  constructor(
    readonly ctx: ContextData | null,
    public cli: Pinned<CommandLineArguments> | null,
    readonly verb: Bytes,
    readonly install: (a: ContextData, b: Pinned<CommandLineArguments>) => void,
  ) {}

  onAnalyze(this: Pinned<Analyzer>, result: Pinned<DependenciesScannerResult>): void {
    // TODO: add separate argument that makes it so positionals[1..] is not done and instead the positionals are passed
    makeOnce(OWNED_KEYS, 0, () => {
      return mappedList<Bytes, Bytes>(result.dependencies.keys(), item => kept(item));
    });
    const owned = OWNED_KEYS[0]!;
    makeOnce(POSITIONALS, 0, () => {
      const all: Lasting<Bytes[]> = [this.verb];
      const bytess = owned.all();
      const vec = pinned(new Vec<Bytes>());
      for (const item of all) vec.push(item);
      for (const item of bytess) vec.push(item);
      return vec;
    });
    const positionals = POSITIONALS[0]!;
    const cli = this.cli!;
    const ctx = this.ctx!;
    cli.positionals = positionals.all();
    via_bundlerErrorErrorFromRuntimeErrorError_ThrownRuntimeErrorError(() => this.install(ctx, cli));
    exit(0);
  }
}

const OWNED_KEYS: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(null);
const POSITIONALS: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(null);
