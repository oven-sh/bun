// The scripts of static workers are modules of the program, which only run in the threads that start at them.
import { SYSTEM_PREFIX } from "../system";
import type { File } from "./file";
import type { Graph } from "./graph";

/** Whether the entry may start a worker at itself, which takes some way to tell the threads apart. */
export const MAY_START_ITSELF = /\b(isMainThread|parentPort|workerData|threadId)\b/;

/** A change of the user or the program would not reach another process. The rest asks for a worker or a memory that only the engine has. */
export const NEEDS_THREADS =
  /\b((sete?[gu]id|(set|init)groups|execve)(\?\.)?\(|eval: true|SHARE_ENV\b|Memory\([^()]*\bshared\b)/;

/** The statement that runs a worker's script in place of the rest of the program. See runtime/system/threads.js. */
export function dispatchOf(graph: Graph, numbers: Map<File, number>, pathOf: (file: File) => string) {
  const table = graph.workers.map(file => [numbers.get(file), pathOf(file), ...graph.host.namesOfWorker!(file.path)]);
  return `${SYSTEM_PREFIX}runWorker(${JSON.stringify(table)}, __runAsWorker);\n`;
}
