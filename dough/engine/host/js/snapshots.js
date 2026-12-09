"use strict";
// `Bun.generateHeapSnapshot`, in the formats of the Web Inspector and of V8
const [ROOT, , OBJECT, FUNCTION, STRING, , BIGINT, , SCOPE] = Array(9).keys();
const STRIDE = 6;
const addressOf = place => "0x" + (place * 16).toString(16);

function ofInspector(isForDebugging) {
  const [all, edges, nodeClassNames, edgeNames, labels, global] = binding.heapGraph();
  const nodes = [];
  for (let i = 0; i < all.length; i += STRIDE) {
    const sort = all[i + 3];
    const isPublic = sort === ROOT || sort === FUNCTION || sort === STRING || sort === BIGINT || sort === SCOPE;
    const flags = sort === OBJECT ? (nodeClassNames[all[i + 2]] in globalThis && nodeClassNames[all[i + 2]] !== "Object" ? 0 : 2) : +!isPublic;
    nodes.push(all[i], all[i + 1], all[i + 2], flags);
    if (isForDebugging) nodes.push(all[i + 4], addressOf(all[i + 5]), "0x0");
  }
  const type = isForDebugging ? "GCDebugging" : "Inspector";
  const snapshot = { version: 3, type, nodes, nodeClassNames, edges, edgeTypes: ["Internal", "Property", "Index", "Variable"], edgeNames };
  if (!isForDebugging) return snapshot;
  const [roots, reason] = [[global, labels.push("ProtectedValues") - 1, 0], labels.push("StrongReferences") - 1];
  for (let e = 0; e < edges.length && edges[e] === 0; e += 4) roots.push(edges[e + 1], reason, 0);
  return Object.assign(snapshot, { roots, labels });
}

const NODE_TYPES = "hidden,array,string,object,code,closure,regexp,number,native,synthetic,concatenated string,sliced string,symbol,bigint,object shape";
const META = {
  node_fields: ["type", "name", "id", "self_size", "edge_count", "trace_node_id", "detachedness"],
  node_types: [NODE_TYPES.split(","), "string", "number", "number", "number", "number", "number"],
  edge_fields: ["type", "name_or_index", "to_node"],
  edge_types: [["context", "element", "property", "internal", "hidden", "shortcut", "weak"], "string_or_number", "node"],
  trace_function_info_fields: ["function_id", "name", "script_name", "script_id", "line", "column"],
  trace_node_fields: ["id", "function_info_index", "count", "size", "children"],
  sample_fields: ["timestamp_us", "last_assigned_id"],
  location_fields: ["object_index", "script_id", "line", "column"],
};

function ofV8() {
  const [nodes, edges, node_count, edge_count, texts] = binding.heapGraphForV8();
  const snapshot = JSON.stringify({ meta: META, node_count, edge_count, trace_function_count: 0 });
  const rest = JSON.stringify({ trace_function_infos: [], trace_tree: [], samples: [], locations: [], strings: texts.map(s => s.toWellFormed()) });
  return `{"snapshot":${snapshot},"nodes":[${nodes}],"edges":[${edges}],${rest.slice(1)}\n`;
}

exports.addressOf = v => addressOf(binding.placeInHeap(v));
exports.generateHeapSnapshotForDebugging = function generateHeapSnapshotForDebugging() {
  return ofInspector(true);
};
exports.generateHeapSnapshot = function generateHeapSnapshot(format) {
  if (typeof format === "string" && format !== "v8" && format !== "jsc") {
    throw new TypeError('Bun.generateHeapSnapshot() expects "jsc", "v8" or undefined as its first argument');
  }
  if (format !== "v8") return ofInspector(false);
  const as = arguments[1];
  if (typeof as === "string" && as !== "arraybuffer") {
    throw new TypeError('Bun.generateHeapSnapshot("v8") expects "arraybuffer" or undefined as its second argument');
  }
  return as === "arraybuffer" ? new TextEncoder().encode(ofV8()).buffer : ofV8();
};
