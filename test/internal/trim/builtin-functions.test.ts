import { describe, expect, test } from "bun:test";

import { findBuiltinFunctions, type EntryPoint } from "../../../scripts/build/trim/entry-points.ts";
import type { GraphReading } from "../../../scripts/build/trim/graph.ts";
import { cutFunctions, partition } from "../../../scripts/build/trim/partition.ts";
import { featureIndexLimit, type BuiltinFunction } from "../../../scripts/build/trim/types.ts";
import { A, abc, graphOf, tableOutput, type Guard, type Section } from "./toy-graph.ts";

const isCode = (output: string) => output === ".text";
const entryPoint = (guard: number, entry: number, feature: number, stub: EntryPoint["stub"]): EntryPoint => ({
  guard,
  entry,
  feature,
  stub,
  origin: "NativeCode",
  builtin: undefined,
  entrySection: "toy.o\0" + entry,
});

function cut(
  sections: Record<string, Section>,
  functions: BuiltinFunction[],
  { added = [], guards = [] }: { added?: [code: string, entry: string][]; guards?: Guard[] } = {},
) {
  const { graph, node } = graphOf(sections);
  const reading: GraphReading = {
    graph,
    recordSections: [],
    resolve: () => undefined,
    failures: [],
    statistics: {},
  };
  const tables = {
    reading,
    model: abc,
    uses: { entries: [], functions },
    isCode,
    demangle: (names: string[]) => names,
  };
  const guarded = guards.map(([guard, entry, feature]) => entryPoint(node(guard), node(entry), feature, "Abort"));
  const recorded = added.map(([code, entry]) => entryPoint(node(code), node(entry), 127, "Throw"));
  const found = findBuiltinFunctions(tables, recorded, guarded);
  const input = { graph, entryPoints: guarded, model: abc, isMovable: isCode, isCode };
  const byFeatures = partition(input);
  const result = cutFunctions(byFeatures, input, found);
  return {
    byFeatures,
    result,
    groups: found.groups,
    members: (name: string) =>
      result.sets[result.setOf[node(name)]!]!.map(member =>
        member < featureIndexLimit ? member : found.groups[member - featureIndexLimit]!,
      ),
    retained: Object.keys(sections).filter(name => result.isRetained[node(name)] === 1),
  };
}

const slice: BuiltinFunction = { id: 7, holder: 1, nativeSymbols: ["jsSlice"] };
const fill: BuiltinFunction = { id: 8, holder: 1, nativeSymbols: ["jsFill"] };
const parse: BuiltinFunction = { id: 9, holder: 2, nativeSymbols: ["jsParse"] };
const small = 64;
const large = 8192;

describe("the functions in property tables", () => {
  const program: Record<string, Section> = {
    main: { root: true, to: ["table", "shared"] },
    table: { output: tableOutput, to: ["jsSlice", "jsFill", "jsParse", "other"] },
    jsSlice: { size: large, to: ["copy", "shared"] },
    jsFill: { size: small, to: ["copy"] },
    jsParse: { size: small },
    other: { size: small },
    copy: { size: small },
    shared: { size: small },
  };

  test("a large one is a group, and what is left of a class", () => {
    const { groups, members, retained } = cut(program, [slice, fill, parse]);
    expect(groups).toEqual([[7], [8], [9]]);
    expect(members("jsSlice")).toEqual([[7]]);
    expect(members("jsFill")).toEqual([[8]]);
    expect(members("copy")).toEqual([[7], [8]]);
    expect(retained).toEqual(["main", "table", "other", "shared"]);
    const ofOneClass = cut({ ...program, jsSlice: { size: small } }, [slice, fill, parse]);
    expect(ofOneClass.groups).toEqual([[7, 8], [9]]);
  });

  test("one that other code calls stays, and is no failure", () => {
    const { retained, byFeatures } = cut({ ...program, main: { root: true, to: ["table", "jsFill"] } }, [slice, fill]);
    expect(byFeatures.failures).toEqual([]);
    expect(retained).toContain("jsFill");
    expect(retained).not.toContain("jsSlice");
  });

  test("code that adds one to an object without a table says so, and what doesn't say so keeps it", () => {
    const sections: Record<string, Section> = {
      main: { root: true, to: ["jsSlice", "jsFill"] },
      jsSlice: {},
      jsFill: {},
    };
    expect(cut(sections, [slice, fill], { added: [["main", "jsSlice"]] }).retained).toEqual(["main", "jsFill"]);
  });

  test("one that a feature guards goes with the feature", () => {
    const sections: Record<string, Section> = {
      main: { root: true, to: ["jsSlice", "table"] },
      table: { output: tableOutput, to: ["jsFill"] },
      jsSlice: { to: ["copy"] },
      jsFill: { to: ["copy"] },
      copy: {},
    };
    const { members } = cut(sections, [slice, fill], { guards: [["main", "jsSlice", A]] });
    expect(members("jsSlice")).toEqual([A]);
    expect(members("jsFill")).toEqual([[8]]);
    expect(members("copy")).toEqual([A, [8]]);
  });

  test("one that is folded with another function stays", () => {
    const folded = { ...program, jsSlice: { size: large, foldedWith: ["jsOther"] } };
    expect(cut(folded, [slice]).retained).toContain("jsSlice");
  });

  test("each lies beside the others, however small it is", () => {
    const { result } = cut(program, [slice, fill, parse]);
    expect(result.groups.map(({ set }) => result.sets[set]!.length)).toEqual([1, 2, 1, 1]);
  });
});
