// Formats small files with Prettier. Its babel and acorn parsers keep a position in the lastIndex of module-level RegExps, so
// threads cannot share those.
import * as estree from "prettier/plugins/estree";
import * as meriyah from "prettier/plugins/meriyah";
import { format } from "prettier/standalone";
import graph from "../overhead/programs/c-graph.mjs" with { type: "text" };
import nbody from "../overhead/programs/c-nbody.mjs" with { type: "text" };
import sort from "../overhead/programs/c-sort.mjs" with { type: "text" };
import http from "../overhead/programs/d-http.mjs" with { type: "text" };
import pool from "../overhead/programs/d-pool.mjs" with { type: "text" };
import { count, measureAsync, parallelAsync, scale } from "./harness.mjs";

const sources = [graph, nbody, sort, http, pool];

await measureAsync(() =>
  parallelAsync(async index => {
    let sum = 0;
    for (let job = index; job < 320 * scale; job += count)
      sum += Bun.hash.crc32(
        await format(sources[job % sources.length], { parser: "meriyah", plugins: [meriyah, estree] }),
      );
    return sum;
  }),
);
