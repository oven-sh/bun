/**
 * `build.ts -t <tool> [args…]`: questions about the graph and the log.
 */

import { dirname } from "node:path";
import { BuildLog } from "./build-log.ts";
import { BuildError, assert } from "./error.ts";
import type { Edge, Graph } from "./graph.ts";

const inputsOf = (edge: Edge) => [...edge.inputs, ...edge.implicitInputs, ...edge.orderOnlyInputs];

const tools: Record<string, (graph: Graph, args: string[]) => string[]> = {
  /** The names to give `--target`; with `all`, every file an edge writes. */
  targets(graph, [which]) {
    assert(which === undefined || which === "all", `-t targets takes "all" or nothing, got: ${which}`);
    return graph.edges.flatMap(edge =>
      [...edge.outputs, ...edge.implicitOutputs]
        .filter(out => which === "all" || edge.rule === "phony" || dirname(out) === graph.buildDir)
        .map(out => `${graph.rel(out)}: ${edge.rule}`),
    );
  },

  /** What a file is made from, and what is made from it. */
  query(graph, paths) {
    assert(paths.length > 0, "-t query takes paths from the build directory");
    return paths.flatMap(path => {
      const edge = graph.producer(path);
      const readers = graph.edges.filter(other => inputsOf(other).includes(graph.abs(path)));
      assert(edge !== undefined || readers.length > 0, `No edge reads or writes ${path}`);
      const list = (mark: string, files: string[]) => files.map(file => `    ${mark}${graph.rel(file)}`);
      return [
        `${path}:`,
        ...(edge === undefined
          ? []
          : [
              `  input: ${edge.rule}`,
              ...list("", edge.inputs),
              ...list("implicit ", edge.implicitInputs),
              ...list("order-only ", edge.orderOnlyInputs),
              ...list("validation ", edge.validations),
            ]),
        "  outputs:",
        ...list(
          "",
          readers.flatMap(reader => reader.outputs),
        ),
      ];
    });
  },

  /** What the command read the last time it ran, beyond its edge's inputs: the headers of an object. */
  deps(graph, targets) {
    assert(targets.length > 0, "-t deps takes paths from the build directory");
    const log = new BuildLog(graph.buildDir, "read");
    return targets.flatMap(target => {
      const ran = log.writerOf(log.id(graph.target(target).outputs[0]!));
      if (ran === undefined) return [`${target}: has not been built`];
      return [`${target}:`, ...ran.discovered.map(file => `    ${log.paths[file]}`)];
    });
  },

  /** The command that writes each target, or each file a phony names; with none named, every command of the graph. */
  commands(graph, targets) {
    const edges = new Set(targets.length > 0 ? targets.map(t => graph.target(t)) : graph.edges);
    for (const edge of edges) {
      if (edge.rule !== "phony") continue;
      for (const named of edge.inputs.flatMap(input => graph.producer(input) ?? [])) edges.add(named);
    }
    return [...edges].filter(edge => edge.rule !== "phony").map(edge => graph.commandLine(edge));
  },
};

export function inspector([tool, ...args]: string[]): (graph: Graph) => string {
  if (tool === undefined || !Object.hasOwn(tools, tool)) {
    throw new BuildError(`Unknown tool: -t ${tool ?? ""}`, { hint: `Tools: ${Object.keys(tools).join(", ")}` });
  }
  return graph =>
    tools[tool]!(graph, args)
      .map(line => line + "\n")
      .join("");
}
