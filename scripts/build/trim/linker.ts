import type { Place } from "./clusters.ts";
import type { GraphReading, SectionGraph } from "./graph.ts";
import type { NamedBytes } from "./icu-data.ts";
import type { Constant } from "./packing.ts";
import type { Partition } from "./partition.ts";
import type { OutputPolicy } from "./ranges.ts";
import type { FeatureModel } from "./types.ts";

export type LinkName = "first" | "second";

export interface Link {
  name: LinkName;
  executable: string;
  map: string;
  log: string;
}

export interface LinkArguments {
  last: string[];
  // Index into Linker.command → the argument this link gets there.
  replaced: Map<number, string>;
  without?: RegExp;
}

export interface LinkRequest extends LinkArguments {
  name: LinkName;
  // Called per input of a response file. undefined leaves the input out.
  rewrite(path: string): string | undefined;
  first: string[];
}

export interface Linker {
  work: string;
  firstLinkName: string;
  output: string;
  command: readonly string[];
  inputs: readonly string[];
  assemble(name: string, text: string): string;
  link(request: LinkRequest): Link;
}

export interface OrderGroup {
  set: number;
  names: string[];
  // Mach-O: order lines that must follow the lines of retained atoms.
  afterRetained: string[];
}

export interface SectionOrder {
  retainedFirst: string[];
  // Parallel to Partition.groups.
  groups: OrderGroup[];
  // Partition.groupsOutsidePrograms.
  groupsOutsidePrograms: number;
  nodes: number[];
  // Object → section → index into `groups`, or -1 for a section of a cluster that is in no group.
  unnamed: Map<string, Map<string, number>>;
  // ELF: see clusters.ts. `unnamed` is by object and section, with a space between them.
  clustered?: { names: (Place & { group: number; name: string })[]; unnamed: Map<string, Place> };
  // ELF: the names of the variables that come first.
  variables?: string[];
  // ELF: by name. One without a name is there by object and section, until it gets one.
  constants?: Map<string, Constant>;
}

export interface LinkerFormat extends OutputPolicy {
  firstInputs: string[];
  builtinModulesOutput: string;
  supportObjects(tableRoom: number): string[];
  prepareInput(path: string): string;
  // `objects` were compiled from bitcode by `first`. Returns what is linked in place of the bitcode before the graph is read, and
  // again by the second link; undefined: nothing changed, the graph of `first` is read.
  prepareCompiledObjects(objects: string[], first: Link): string[] | undefined;
  // What stands for an input, which is no bitcode itself, in a link that takes compiled objects in place of the bitcode. undefined: nothing.
  withoutBitcode(path: string): string | undefined;
  // Asked behind prepareCompiledObjects(). true: the second link takes the inputs of the first, bitcode and all, and compiles it again.
  relinksSameInputs(): boolean;
  compiledObjects(link: "first" | "second"): string[];
  firstLinkArguments(): LinkArguments;
  secondLinkArguments(order: SectionOrder): LinkArguments;
  read(link: Link): GraphReading;
  namedBytes(link: Link): NamedBytes | undefined;
  orderOf(graph: SectionGraph, partition: Partition, model: FeatureModel): SectionOrder;
  // Adds the new names to `order`. Returns original path → edited copy.
  nameUnnamedSections(order: SectionOrder, writable: string[]): Map<string, string>;
  writeTable(table: Buffer): void;
  // ELF: tells the executable where its clusters are.
  writeClusters?(graph: SectionGraph): void;
  tidyUp(): void;
}
