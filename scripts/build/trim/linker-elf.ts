import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { BuildError } from "../error.ts";
import { isElfObject } from "./binary-reader.ts";
import { placeInClusters, rangesOfClusters, rangesSection, variablesOfClusters, type Place } from "./clusters.ts";
import { openElf } from "./elf-file.ts";
import { readElfGraph } from "./elf-graph.ts";
import { nameSections, splitMergeableSections } from "./elf-object-editor.ts";
import { isCode, isMovable } from "./elf-objects.ts";
import type { SectionGraph } from "./graph.ts";
import { withSimilarGroupsTogether } from "./group-order.ts";
import { namedBytesOfElf } from "./icu-data.ts";
import { createSectionOrder, findCompiledObjects, groupOfNode, writeTableIntoSection } from "./linker-common.ts";
import type { Linker, LinkerFormat, SectionOrder } from "./linker.ts";
import { withConstantsPacked } from "./packing.ts";
import type { Partition } from "./partition.ts";
import type { FeatureModel } from "./types.ts";

export const unnamedSectionPrefix = "bun_unnamed_";

const debuggerOnlyFlags = /^-Wl,--(gdb-index|compress-debug-sections=.*)$/;
const orderFlag = "-Wl,--symbol-ordering-file=";
const trimTableSection = ".bun_trim";
const commonFlags = ["-Wl,--print-icf-sections", "-Wl,--save-temps=prelink"];

const roomSource = (room: number) => `.section ${trimTableSection},"aR",@progbits\n.p2align 3\n.zero ${room}\n`;

const copyPath = (folder: string, path: string) => join(folder, isAbsolute(path) ? path.slice(1) : path);

const noGroup = -1;
const severalGroups = -2;

/**
 * Each cluster has the groups in their order, and then what is in none, so that a feature is one piece in it. An executable
 * has room for few cuts. So the groups that programs lack are all in front, in one piece, with the first cluster last.
 */
export function namesOfClusters({ clustered, groups, groupsOutsidePrograms }: SectionOrder): string[] {
  const turn = ({ cluster, group }: { cluster: number; group: number }) =>
    group !== noGroup && group < groupsOutsidePrograms ? -1 - cluster : cluster;
  const position = (group: number) => (group === noGroup ? groups.length : group);
  return (clustered?.names ?? [])
    .toSorted((a, b) => turn(a) - turn(b) || position(a.group) - position(b.group) || a.rank - b.rank)
    .map(({ name }) => name);
}

function orderOf(graph: SectionGraph, byRank: Partition, model: FeatureModel, commandOrder: string): SectionOrder {
  const places = placeInClusters(graph, commandOrder, isCode);
  const partition = places.size > 0 ? withSimilarGroupsTogether(byRank, model.features) : byRank;
  const groupOf = (node: number) => groupOfNode(graph, partition, isMovable, node);
  const namesOf = (node: number) => [...graph.names[node]!, ...(graph.aliases.get(node) ?? []).map(([, name]) => name)];
  const groupOfName = new Map<string, number>();
  for (let node = 0; node < graph.count; node++) {
    if (!isMovable(graph.output[node]!)) continue;
    const group = groupOf(node);
    for (const name of namesOf(node)) {
      const before = groupOfName.get(name);
      groupOfName.set(name, before === undefined || before === group ? group : severalGroups);
    }
  }
  const order = createSectionOrder(partition);
  order.clustered = { names: [], unnamed: new Map<string, Place>() };
  order.constants = new Map();
  order.variables = variablesOfClusters(graph, places).filter(name => !groupOfName.has(name));
  for (let node = 0; node < graph.count; node++) {
    const group = groupOf(node);
    const place = isMovable(graph.output[node]!) ? places.get(node) : undefined;
    if ((group === noGroup && place === undefined) || graph.object[node] === "<internal>") continue;
    const names = namesOf(node).filter(name => groupOfName.get(name) === group);
    if (group !== noGroup) {
      order.groups[group]!.names.push(...names);
      order.nodes.push(node);
    }
    if (place !== undefined) order.clustered.names.push(...names.map(name => ({ ...place, group, name })));
    const [output, key] = [graph.output[node]!, `${graph.object[node]} ${graph.section[node]}`];
    if (!isCode(output)) {
      const constant = {
        output,
        set: partition.setOf[node]!,
        cluster: place?.cluster,
        size: graph.size[node]!,
        alignment: graph.alignment[node]!,
      };
      for (const name of names.length > 0 ? names : [key]) order.constants.set(name, constant);
    }
    if (names.length > 0) continue;
    if (place !== undefined) order.clustered.unnamed.set(key, place);
    const sections = order.unnamed.get(graph.object[node]!);
    if (sections === undefined) order.unnamed.set(graph.object[node]!, new Map([[graph.section[node]!, group]]));
    else sections.set(graph.section[node]!, group);
  }
  return order;
}

export function elf(linker: Linker): LinkerFormat {
  const { work, output, command } = linker;
  const orderAt = command.findIndex(argument => argument.startsWith(orderFlag));
  const commandOrder = orderAt >= 0 ? readFileSync(command[orderAt]!.slice(orderFlag.length), "latin1") : "";
  const orderFile = join(work, "order.txt");
  const buildFolder = resolve(dirname(output)) + sep;
  const isInBuildFolder = (path: string) => (resolve(path) + sep).startsWith(buildFolder);
  const inputDirectories = new Set([work, ...linker.inputs.map(path => dirname(path))].filter(isInBuildFolder));
  const ownNames = new Map<string, string>();
  const underOwnName = (path: string) => {
    if (isInBuildFolder(path)) return path;
    let name = ownNames.get(path);
    if (name === undefined) {
      const folder = join(work, "elsewhere", String(ownNames.size));
      mkdirSync(folder, { recursive: true });
      name = join(folder, basename(path));
      symlinkSync(resolve(path), name);
      ownNames.set(path, name);
      inputDirectories.add(folder);
    }
    return name;
  };
  const executableNames = { first: linker.firstLinkName, second: basename(output) };
  const listCompiledObjects = (link: "first" | "second") =>
    findCompiledObjects(inputDirectories, executableNames[link]);
  const tidyUp = () => {
    for (const object of [...listCompiledObjects("first"), ...listCompiledObjects("second")]) rmSync(object);
  };
  tidyUp();
  const splitCopies = new Map<string, string>();
  let splitOrdinal = 0;
  const splitInPlace = (path: string) => splitMergeableSections(path, `${unnamedSectionPrefix}piece${splitOrdinal++}`);
  return {
    firstInputs: [],
    builtinModulesOutput: ".bun_builtins",
    isMovable,
    canBeFilled: output => isMovable(output) || output === ".data" || output === ".data.rel.ro",
    isCode,
    supportObjects: room => [linker.assemble("room.s", roomSource(room))],
    prepareInput(path) {
      if (!isElfObject(path)) return underOwnName(path);
      let copy = splitCopies.get(path);
      if (copy === undefined) {
        copy = copyPath(join(work, "split"), path);
        mkdirSync(dirname(copy), { recursive: true });
        copyFileSync(path, copy, constants.COPYFILE_FICLONE);
        splitInPlace(copy);
        splitCopies.set(path, copy);
      }
      return copy;
    },
    prepareCompiledObjects(objects) {
      for (const object of objects) splitInPlace(object);
      return objects.length > 0 ? objects : undefined;
    },
    withoutBitcode: path => path,
    relinksSameInputs: () => false,
    compiledObjects(link) {
      const objects = listCompiledObjects(link);
      const empty = objects.filter(object => statSync(object).size === 0);
      if (empty.length > 0) {
        throw new BuildError(
          `the linker left ${empty.length} empty files for objects compiled from bitcode: it does so when it has a ThinLTO cache; link without one`,
        );
      }
      return objects;
    },
    firstLinkArguments: () => ({
      last: [...commonFlags, "-Wl,--strip-debug"],
      replaced: new Map(),
      without: debuggerOnlyFlags,
    }),
    secondLinkArguments(order) {
      // What the command's file lists lies together: first of every group, then of no group.
      const names = order.groups.flatMap(group => group.names);
      const listed = new Set(commandOrder.split("\n"));
      const isListed = (name: string) => listed.has(name);
      // The first mention of a name counts.
      const lines = [
        ...namesOfClusters(order),
        ...(order.variables ?? []),
        ...names.filter(isListed),
        commandOrder,
        ...names.filter(name => !isListed(name)),
      ];
      writeFileSync(orderFile, withConstantsPacked(lines, order.constants ?? new Map()).join("\n") + "\n", "latin1");
      if (orderAt >= 0) return { last: [...commonFlags], replaced: new Map([[orderAt, orderFlag + orderFile]]) };
      return { last: [...commonFlags, orderFlag + orderFile, "-Wl,--no-warn-symbol-ordering"], replaced: new Map() };
    },
    read: link => readElfGraph(link.executable, link.map, link.log),
    namedBytes: link => namedBytesOfElf(link.executable),
    orderOf: (graph, partition, model) => orderOf(graph, partition, model, commandOrder),
    nameUnnamedSections(order, writable) {
      const editedInPlace = new Set([...writable, ...splitCopies.values()]);
      const copies = new Map<string, string>();
      let ordinal = 0;
      for (const [object, sections] of order.unnamed) {
        if (!existsSync(object)) continue;
        let path = object;
        if (!editedInPlace.has(object)) {
          path = copyPath(join(work, "named"), object);
          mkdirSync(dirname(path), { recursive: true });
          copyFileSync(object, path);
          copies.set(object, path);
        }
        for (const [section, name] of nameSections(path, new Set(sections.keys()), unnamedSectionPrefix + ordinal++)) {
          const group = sections.get(section)!;
          if (group !== noGroup) order.groups[group]!.names.push(name);
          const place = order.clustered?.unnamed.get(`${object} ${section}`);
          if (place !== undefined) order.clustered!.names.push({ ...place, group, name });
          const constant = order.constants?.get(`${object} ${section}`);
          if (constant !== undefined) order.constants!.set(name, constant);
        }
      }
      return copies;
    },
    writeTable(table) {
      const file = openElf(resolve(output), "r+");
      if (file === undefined) throw new BuildError(`${output} is not an ELF file`);
      try {
        const room = file.sections.find(section => section.name === trimTableSection);
        writeTableIntoSection(file.fd, table, output, trimTableSection, room);
      } finally {
        closeSync(file.fd);
      }
    },
    writeClusters(graph) {
      const node = graph.section.indexOf(rangesSection);
      if (node < 0) return;
      const ranges = rangesOfClusters(graph, commandOrder, { isCode, isMovable });
      if (graph.size[node] !== ranges.byteLength) {
        throw new BuildError(`section ${rangesSection} has ${graph.size[node]} bytes instead of ${ranges.byteLength}`);
      }
      const file = openElf(resolve(output), "r+")!;
      try {
        const { address, offset } = file.sections.find(({ name }) => name === graph.output[node])!;
        writeSync(file.fd, ranges, 0, ranges.byteLength, offset + graph.address[node]! - address);
      } finally {
        closeSync(file.fd);
      }
    },
    tidyUp,
  };
}
