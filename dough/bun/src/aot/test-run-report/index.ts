"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { mappedList } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { logsStages } from "../statistics.ts";
import { Destination, printTo } from "../../bun-core/output.ts";
import type { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import { lookupTextOf } from "../../codegen/aot-builtin-table.ts";
import { flush } from "../../model/core/output.ts";

export class CountsOfScan implements Value {
  constructor(
    public filesAtStart: usize,
    public filesBeside: usize,
    public milliseconds: Wide,
    public builtins: usize,
    public namesAdded: usize,
    public exports: usize,
    public modules: usize,
    public handedOn: usize,
    public mocksAnyModule: boolean,
    public handsOnAnyModule: boolean,
    public spiesOnObjectsFromSomewhere: boolean,
    public textsLeftOut: usize,
    public filesRead: usize,
    public runners: usize,
    public runnersBesideAll: usize,
  ) {}

  moved(): CountsOfScan {
    return new CountsOfScan(
      this.filesAtStart,
      this.filesBeside,
      this.milliseconds,
      this.builtins,
      this.namesAdded,
      this.exports,
      this.modules,
      this.handedOn,
      this.mocksAnyModule,
      this.handsOnAnyModule,
      this.spiesOnObjectsFromSomewhere,
      this.textsLeftOut,
      this.filesRead,
      this.runners,
      this.runnersBesideAll,
    );
  }

  become(this: Pinned<CountsOfScan>, other: CountsOfScan): void {
    this.filesAtStart = other.filesAtStart;
    this.filesBeside = other.filesBeside;
    this.milliseconds = other.milliseconds;
    this.builtins = other.builtins;
    this.namesAdded = other.namesAdded;
    this.exports = other.exports;
    this.modules = other.modules;
    this.handedOn = other.handedOn;
    this.mocksAnyModule = other.mocksAnyModule;
    this.handsOnAnyModule = other.handsOnAnyModule;
    this.spiesOnObjectsFromSomewhere = other.spiesOnObjectsFromSomewhere;
    this.textsLeftOut = other.textsLeftOut;
    this.filesRead = other.filesRead;
    this.runners = other.runners;
    this.runnersBesideAll = other.runnersBesideAll;
  }

  static default(): Pinned<CountsOfScan> {
    "use inline";
    return new CountsOfScan(
      /* filesAtStart */ 0,
      /* filesBeside */ 0,
      /* milliseconds */ new Wide(0n, 0n),
      /* builtins */ 0,
      /* namesAdded */ 0,
      /* exports */ 0,
      /* modules */ 0,
      /* handedOn */ 0,
      /* mocksAnyModule */ false,
      /* handsOnAnyModule */ false,
      /* spiesOnObjectsFromSomewhere */ false,
      /* textsLeftOut */ 0,
      /* filesRead */ 0,
      /* runners */ 0,
      /* runnersBesideAll */ 0,
    );
  }
}

export const enum FileLeavesOpenKind {
  MocksUnspelledModule,
  HandsOnUnspelledModule,
  LetsSpyOnGo,
  MayStoreLoaderFunction,
  SpiesUnderNamesFromOutside,
  HoldsTextThatSpies,
}
export type FileLeavesOpen =
  | { readonly kind: FileLeavesOpenKind.MocksUnspelledModule }
  | { readonly kind: FileLeavesOpenKind.HandsOnUnspelledModule }
  | { readonly kind: FileLeavesOpenKind.LetsSpyOnGo }
  | { readonly kind: FileLeavesOpenKind.MayStoreLoaderFunction }
  | { readonly kind: FileLeavesOpenKind.SpiesUnderNamesFromOutside; readonly textsPassed: usize }
  | { readonly kind: FileLeavesOpenKind.HoldsTextThatSpies; readonly loadsByUnknownPath: boolean };

function say(line: string): void {
  printTo(Destination.Stderr, `${line}\n`);
  flush();
}

function lineOfTexts(counts: Pinned<CountsOfScan>): string {
  return `AOT test run | files that hold code as text which nothing near them can run ${counts.textsLeftOut} | of ${counts.filesRead} files read ${counts.runners} can run code that no build has seen, ${counts.runnersBesideAll} of them beside every test file`;
}

function lineOfScan(counts: Pinned<CountsOfScan>): string {
  return `AOT test run | scan of ${counts.filesAtStart} files and ${counts.filesBeside} beside them | ${counts.milliseconds.text()} ms | sites: built-ins ${counts.builtins} | names added ${counts.namesAdded} | exports ${counts.exports} | modules ${counts.modules} | handed on ${counts.handedOn} | mocks any module ${counts.mocksAnyModule} | hands on any module ${counts.handsOnAnyModule} | spies on objects from somewhere ${counts.spiesOnObjectsFromSomewhere}`;
}

export function sayScan(counts: Pinned<CountsOfScan>): void {
  "use inline";
  if (logsStages()) {
    say(lineOfTexts(counts));
    say(lineOfScan(counts));
  }
}

function lineOfWhatTestsReplace(variables: usize, files: usize, mocked: usize, anyName: boolean, names: usize, anyModule: boolean): string {
  return `AOT test run | variables that tests may replace ${variables} in ${files} files | modules that may be mocked ${mocked} | a spy under any name ${anyName} | names that spies on objects from somewhere spell ${names} | such a spy may reach any module ${anyModule}`;
}

export function sayWhatTestsReplace(
  variables: usize,
  files: usize,
  mocked: usize,
  anyName: boolean,
  names: usize,
  anyModule: boolean,
): void {
  "use inline";
  if (logsStages()) say(lineOfWhatTestsReplace(variables, files, mocked, anyName, names, anyModule));
}

function lineOfFilesThatMayRunAgain(count: usize): string {
  "use inline";
  return `AOT modules | CommonJS files that may run again ${count}`;
}

export function sayFilesThatMayRunAgain(count: usize): void {
  "use inline";
  if (logsStages()) say(lineOfFilesThatMayRunAgain(count));
}

function lineOfFilesTakenOutBehindFactories(count: usize): string {
  "use inline";
  return `AOT test run | files that a factory in flight may take out ${count}`;
}

export function sayFilesTakenOutBehindFactories(count: usize): void {
  "use inline";
  if (logsStages()) say(lineOfFilesTakenOutBehindFactories(count));
}

function lineOfEsPackagesThatMocksName(count: usize): string {
  "use inline";
  return `AOT modules | ES packages that mocks name, which may run again ${count}`;
}

export function sayEsPackagesThatMocksName(count: usize): void {
  "use inline";
  if (logsStages()) say(lineOfEsPackagesThatMocksName(count));
}

function lineOfReloadableFiles(esModules: usize, commonjsFiles: usize, compiled: usize): string {
  "use inline";
  return `AOT modules | files that a module mock may load again: ES modules ${esModules} | CommonJS files ${commonjsFiles} | of ${compiled} compiled files`;
}

export function sayReloadableFiles(esModules: usize, commonjsFiles: usize, compiled: usize): void {
  if (logsStages()) say(lineOfReloadableFiles(esModules, commonjsFiles, compiled));
}

export class CodeOutsideRun implements Value {
  constructor(
    public files: usize,
    readonly parsedAtFirst: usize,
    public parsedLater: usize,
    public importWhatIsSought: usize,
    public takeFromTestRunner: usize,
  ) {}
}

function lineOfCodeOutsideRun(asked: usize, counts: Pinned<CodeOutsideRun>): string {
  const { files, parsedAtFirst, parsedLater, importWhatIsSought, takeFromTestRunner } = counts;
  return `AOT test run | files on disk that the run does not reach ${files}, asked about ${asked} files of the run | parsed because they write the last word of one ${parsedAtFirst}, later ${parsedLater} | of those parsed ${takeFromTestRunner} take from the test runner | ${importWhatIsSought} take nothing from it and import what is sought`;
}

export function sayCodeOutsideRun(asked: usize, counts: Pinned<CodeOutsideRun>): void {
  "use inline";
  if (logsStages()) say(lineOfCodeOutsideRun(asked, counts));
}

function lineOfWhoseFiles(ofTests: usize, behindHelpers: usize, ofProduct: usize, ofNeither: usize): string {
  return `AOT test run | files of the project and its packages: the tests' ${ofTests}, ${behindHelpers} of them imported by a file that takes nothing from the test runner | the product's ${ofProduct} | neither's ${ofNeither}`;
}

export function sayWhoseFiles(ofTests: usize, behindHelpers: usize, ofProduct: usize, ofNeither: usize): void {
  "use inline";
  if (logsStages()) say(lineOfWhoseFiles(ofTests, behindHelpers, ofProduct, ofNeither));
}

function lineOfLoadThatGoesOn(filesOfWorkers: usize): string {
  "use inline";
  return `AOT load goes on | with ${filesOfWorkers} more files that Workers start from`;
}

export function sayLoadGoesOn(filesOfWorkers: usize): void {
  "use inline";
  if (filesOfWorkers !== 0 && logsStages()) say(lineOfLoadThatGoesOn(filesOfWorkers));
}

function lineOfEntriesThatMayAnswer(modules: usize): string {
  "use inline";
  return `AOT test run | an entry in require.cache may answer require() of ${modules} modules of the library`;
}

export function sayEntriesMayAnswer(modules: usize): void {
  "use inline";
  if (modules !== 0 && logsStages()) say(lineOfEntriesThatMayAnswer(modules));
}

function lineOfWhyEveryFile(path: Bytes, why: string): string {
  "use inline";
  return `AOT test run | every file may load again: ${asUtf8(path)} ${why}`;
}

export function sayWhyEveryFile(path: Bytes, why: string): void {
  "use inline";
  if (logsStages()) say(lineOfWhyEveryFile(path, why));
}

function lineOfWhatFileReplaces(path: Bytes, members: Lasting<BuiltinId[]>): string {
  "use inline";
  const members2 = mappedList<BuiltinId, string>(members, item => lookupTextOf(item));
  return `AOT test run | ${asUtf8(path)} replaces: ${members2.all().join(" ")}`;
}

export function sayWhatFileReplaces(path: Bytes, members: Lasting<BuiltinId[]>): void {
  if (members.length !== 0 && logsStages()) say(lineOfWhatFileReplaces(path, members));
}

function lineOfFileChangedOnDisk(path: Bytes): string {
  "use inline";
  return `AOT test run | the run writes, moves or removes a file of its own, which is compared with the disk before it loads: ${asUtf8(path)}`;
}

export function sayFileChangedOnDisk(path: Bytes): void {
  if (logsStages()) say(lineOfFileChangedOnDisk(path));
}

function lineOfFileThatLeavesOpen(path: Bytes, what: FileLeavesOpen): string {
  switch (what.kind) {
    case FileLeavesOpenKind.MocksUnspelledModule:
      return `AOT test run | ${asUtf8(path)} mocks a module that it does not spell`;
    case FileLeavesOpenKind.HandsOnUnspelledModule:
      return `AOT test run | ${asUtf8(path)} hands on a module that it does not spell`;
    case FileLeavesOpenKind.LetsSpyOnGo:
      return `AOT test run | ${asUtf8(path)} lets spyOn go where nobody sees what it is called with`;
    case FileLeavesOpenKind.MayStoreLoaderFunction:
      return `AOT test run | ${asUtf8(path)} stores a function that the loader calls, or hands on an object that takes one`;
    case FileLeavesOpenKind.SpiesUnderNamesFromOutside: {
      const textsPassed = what.textsPassed;
      return `AOT test run | ${asUtf8(path)} spies on an object from somewhere under a name that it does not spell: ${textsPassed} texts are passed to it`;
    }
    case FileLeavesOpenKind.HoldsTextThatSpies: {
      const loadsByUnknownPath = what.loadsByUnknownPath;
      return `AOT test run | ${asUtf8(path)} holds code in a string that spies under a name that nobody reads | it loads by a path that nobody reads itself ${loadsByUnknownPath}`;
    }
  }
}

export function sayFileLeavesOpen(path: Bytes, what: FileLeavesOpen): void {
  "use inline";
  if (logsStages()) say(lineOfFileThatLeavesOpen(path, what));
}

function lineOfPackageThatTakesFromTestRunner(path: Bytes, mocksUnspelledModule: boolean, spiesUnderUnspelledName: boolean): string {
  return `AOT test run | a package takes from the test runner: ${asUtf8(path)} | mocks a module that it does not spell ${mocksUnspelledModule} | spies under a name that it does not spell ${spiesUnderUnspelledName}`;
}

export function sayPackageTakesFromTestRunner(path: Bytes, mocksUnspelledModule: boolean, spiesUnderUnspelledName: boolean): void {
  "use inline";
  if ((mocksUnspelledModule || spiesUnderUnspelledName) && logsStages()) {
    say(lineOfPackageThatTakesFromTestRunner(path, mocksUnspelledModule, spiesUnderUnspelledName));
  }
}
