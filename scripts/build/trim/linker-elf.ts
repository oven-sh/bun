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
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { BuildError } from "../error.ts";
import { isElfObject } from "./binary-reader.ts";
import { openElf } from "./elf-file.ts";
import { readElfGraph } from "./elf-graph.ts";
import { nameSections, splitMergeableSections } from "./elf-object-editor.ts";
import { isCode, isMovable } from "./elf-objects.ts";
import type { SectionGraph } from "./graph.ts";
import { namedBytesOfElf } from "./icu-data.ts";
import { createSectionOrder, findCompiledObjects, groupOfNode, writeTableIntoSection } from "./linker-common.ts";
import type { Linker, LinkerFormat, SectionOrder } from "./linker.ts";
import { findOrderBlocks, splitOrderFile, type OrderedData } from "./order-blocks.ts";
import type { Partition } from "./partition.ts";

export const unnamedSectionPrefix = "bun_unnamed_";

const debuggerOnlyFlags = /^-Wl,--(gdb-index|compress-debug-sections=.*)$/;
const orderFlag = "-Wl,--symbol-ordering-file=";
const trimTableSection = ".bun_trim";
const commonFlags = ["-Wl,--print-icf-sections", "-Wl,--save-temps=prelink"];

const roomSource = (room: number) => `.section ${trimTableSection},"aR",@progbits\n.p2align 3\n.zero ${room}\n`;

const copyPath = (folder: string, path: string) => join(folder, isAbsolute(path) ? path.slice(1) : path);

function orderOf(graph: SectionGraph, partition: Partition, listed: string[][]): SectionOrder {
  const groupOf = (node: number) => groupOfNode(graph, partition, isMovable, node);
  const namesOf = (node: number) => [...graph.names[node]!, ...(graph.aliases.get(node) ?? []).map(([, name]) => name)];
  const groupOfName = new Map<string, number>();
  for (let node = 0; node < graph.count; node++) {
    if (!isMovable(graph.output[node]!)) continue;
    const group = groupOf(node);
    for (const name of namesOf(node)) {
      const before = groupOfName.get(name);
      groupOfName.set(name, before === undefined || before === group ? group : -1);
    }
  }
  const order = createSectionOrder(partition);
  for (let node = 0; node < graph.count; node++) {
    const group = groupOf(node);
    if (group < 0 || graph.object[node] === "<internal>") continue;
    const names = namesOf(node).filter(name => groupOfName.get(name) === group);
    order.groups[group]!.names.push(...names);
    order.nodes.push(node);
    if (names.length > 0) continue;
    const sections = order.unnamed.get(graph.object[node]!);
    if (sections === undefined) order.unnamed.set(graph.object[node]!, new Map([[graph.section[node]!, group]]));
    else sections.set(graph.section[node]!, group);
  }
  order.blocks = findOrderBlocks(graph, listed, namesOf, groupOf);
  return order;
}

function linesOf({ groups, blocks }: SectionOrder): string[] {
  const grouped = groups.flatMap(({ names }, group) => names.map(name => ({ name, group })));
  const groupOfName = new Map(grouped.map(({ name, group }) => [name, group]));
  const groupsFirst = (sections: Pick<OrderedData, "name" | "group">[]) => {
    const ofGroups = sections.filter(({ group }) => group >= 0).sort((a, b) => a.group - b.group);
    return [...ofGroups, ...sections.filter(({ group }) => group < 0)].flatMap(({ name }) => name ?? []);
  };
  const lines = [
    ...blocks.flatMap(({ functions }) =>
      groupsFirst(functions.map(name => ({ name, group: groupOfName.get(name) ?? -1 }))),
    ),
    ...blocks.slice(0, -1).flatMap(({ data }) => groupsFirst(data)),
    // An executable has room for few cuts, so the data of the last and largest block stays with its group.
    ...groupsFirst([...(blocks.at(-1)?.data ?? []), ...grouped]),
  ];
  return [...new Set(lines)];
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
      writeFileSync(orderFile, linesOf(order).join("\n") + "\n", "latin1");
      if (orderAt >= 0) return { last: [...commonFlags], replaced: new Map([[orderAt, orderFlag + orderFile]]) };
      return { last: [...commonFlags, orderFlag + orderFile, "-Wl,--no-warn-symbol-ordering"], replaced: new Map() };
    },
    read: link => readElfGraph(link.executable, link.map, link.log),
    namedBytes: link => namedBytesOfElf(link.executable),
    orderOf: (graph, partition) => orderOf(graph, partition, splitOrderFile(commandOrder)),
    nameUnnamedSections(order, writable) {
      const editedInPlace = new Set([...writable, ...splitCopies.values()]);
      const copies = new Map<string, string>();
      let ordinal = 0;
      const unnamedData = Map.groupBy(
        order.blocks.flatMap(({ data }) => data.filter(({ name }) => name === undefined)),
        ({ object }) => object,
      );
      for (const object of new Set([...order.unnamed.keys(), ...unnamedData.keys()])) {
        if (!existsSync(object)) continue;
        const groupOfSection = order.unnamed.get(object) ?? new Map<string, number>();
        const dataOfSection = new Map(unnamedData.get(object)?.map(data => [data.section, data]));
        let path = object;
        if (!editedInPlace.has(object)) {
          path = copyPath(join(work, "named"), object);
          mkdirSync(dirname(path), { recursive: true });
          copyFileSync(object, path);
          copies.set(object, path);
        }
        const sections = new Set([...groupOfSection.keys(), ...dataOfSection.keys()]);
        for (const [section, name] of nameSections(path, sections, unnamedSectionPrefix + ordinal++)) {
          if (groupOfSection.has(section)) order.groups[groupOfSection.get(section)!]!.names.push(name);
          if (dataOfSection.has(section)) dataOfSection.get(section)!.name = name;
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
    tidyUp,
  };
}
