"use strict";
// BunHeapProfiler.cpp
const ESCAPES = { __proto__: null, "\n": "\\n", "\r": "\\r", "\t": "\\t", "\\": "\\\\", '"': '\\"', "|": "\\|", "`": "\\`" };
const escaped = text => text.replace(/[\0-\x1f\x7f\\"|`]/g, c => ESCAPES[c] ?? "");
const shortened = (text, most) => (text.length > most ? text.slice(0, most - 3) + "..." : text);
const row = (...cells) => "| " + cells.join(" | ") + " |\n";
const folded = (what, head, rows) => `<details>\n<summary>Click to expand ${what}</summary>\n\n${head}${rows.join("")}\n</details>\n\n`;

function bytes(n) {
  if (n < 1024) return n + " B";
  const [unit, name] = n < 2 ** 20 ? [2 ** 10, "KB"] : n < 2 ** 30 ? [2 ** 20, "MB"] : [2 ** 30, "GB"];
  return `${Math.trunc(n / unit)}.${Math.trunc(((n % unit) * 10) / unit)} ${name}`;
}

/** The root is the last. */
function inPostOrder(nodes) {
  const [order, stack, seen] = [[], [[nodes[0], 0]], new Set([nodes[0]])];
  while (stack.length > 0) {
    const top = stack.at(-1), to = top[0].out[top[1]++]?.to;
    if (to === undefined) order.push(stack.pop()[0]);
    else if (!seen.has(to)) seen.add(to), stack.push([to, 0]);
  }
  order.pop();
  return [...order, ...nodes.filter(node => !seen.has(node)), nodes[0]];
}

/** Cooper, Harvey and Kennedy, A Simple, Fast Dominance Algorithm */
function retain(nodes) {
  const order = inPostOrder(nodes), root = order.length - 1;
  const dominators = new Int32Array(order.length).fill(-1);
  order.forEach((node, place) => (node.place = place));
  dominators[root] = root;
  for (let hasChanged = true; hasChanged; ) {
    hasChanged = false;
    for (let place = root - 1; place >= 0; place--) {
      let found = -1;
      for (const { from } of order[place].in) {
        let other = from.place;
        if (dominators[other] < 0) continue;
        while (found >= 0 && other !== found) {
          while (other < found) other = dominators[other];
          while (found < other) found = dominators[found];
        }
        found = other;
      }
      if (found >= 0 && dominators[place] !== found) (dominators[place] = found), (hasChanged = true);
    }
  }
  for (let place = 0; place < root; place++) order[dominators[place] < 0 ? root : dominators[place]].retained += order[place].retained;
}

function chainTo(node) {
  const [queue, holder, seen] = [[node], new Map(), new Set([node])];
  let root;
  for (let i = 0; i < queue.length && root === undefined; i++) {
    const at = queue[i];
    if (at.isRoot && at !== node) root = at;
    else {
      for (const edge of at.in) {
        if (seen.has(edge.from)) continue;
        if (!holder.has(at)) holder.set(at, edge);
        seen.add(edge.from), queue.push(edge.from);
      }
    }
  }
  if (root === undefined && !node.isRoot) return "(no path to GC root found)\n";
  if (root === undefined) return `${node.type}#${node.id} [ROOT] (this object is a GC root)\n`;
  const path = [];
  for (let at = node; at !== undefined && at !== root; at = holder.get(at)?.from) path.push(at);
  path.push(root);
  return path.reverse().map((at, depth) => {
    const edge = holder.get(path[depth + 1]);
    const link = edge === undefined ? "" : (edge.name === "" ? "" : " ." + edge.name) + " -> ";
    return `${"    ".repeat(depth)}${at.type}#${at.id}${at.isRoot ? " [ROOT]" : ""} (${bytes(at.size)})${link}\n`;
  }).join("");
}

module.exports = snapshot => {
  const { nodeClassNames, edgeTypes, edgeNames, labels } = snapshot;
  const [nodes, edges, byId, types] = [[], [], new Map(), new Map()];
  for (let i = 0; i < snapshot.nodes.length; i += 7) {
    const [id, size, type, flags, label] = snapshot.nodes.slice(i, i + 5);
    const about = { id, size, retained: size, type: nodeClassNames[type] ?? "(unknown)", label: labels[label] ?? "" };
    byId.set(id, nodes[nodes.push({ ...about, isInternal: (flags & 1) !== 0, isRoot: false, in: [], out: [], place: 0 }) - 1]);
  }
  for (let i = 0; i < snapshot.edges.length; i += 4) {
    const [from, to, type, data] = snapshot.edges.slice(i, i + 4);
    const kind = edgeTypes[type] ?? "?";
    const name = kind === "Index" ? `[${data}]` : kind === "Property" || kind === "Variable" ? (edgeNames[data] ?? "") : "";
    const edge = { from: byId.get(from), to: byId.get(to), kind, name };
    edges.push(edge), edge.from.out.push(edge), edge.to.in.push(edge);
  }
  for (let i = 0; i < snapshot.roots.length; i += 3) byId.get(snapshot.roots[i]).isRoot = true;
  for (const { to } of nodes[0].out) to.isRoot = true;
  retain(nodes);
  for (const node of nodes) {
    const stats = types.getOrInsertComputed(node.type, name => ({ name, count: 0, size: 0, retained: 0, largest: 0, largestId: 0 }));
    stats.count++, (stats.size += node.size), (stats.retained += node.retained);
    if (node.retained > stats.largest) (stats.largest = node.retained), (stats.largestId = node.id);
  }
  const byRetained = (a, b) => b.retained - a.retained;
  const [sorted, largest, roots] = [[...types.values()].sort(byRetained), nodes.toSorted(byRetained), nodes.filter(node => node.isRoot)];
  const total = nodes.reduce((sum, node) => sum + node.size, 0);
  const code = text => "`" + escaped(text) + "`";
  return [
    "# Bun Heap Profile\n\nGenerated by `bun --heap-prof-md`. This profile contains complete heap data in markdown format.\n\n",
    "**Quick Search Commands:**\n```bash\ngrep '| `Function`' file.md            # Find all Function objects\n",
    "grep 'gcroot=1' file.md               # Find all GC roots\n",
    "grep '| 12345 |' file.md              # Find object #12345 or edges involving it\n```\n\n---\n\n",
    "## Summary\n\n| Metric | Value |\n|--------|------:|\n",
    row("Total Heap Size", `${bytes(total)} (${total} bytes)`) + row("Total Objects", nodes.length) + row("Total Edges", edges.length),
    row("Unique Types", sorted.length) + row("GC Roots", roots.length),
    "\n## Top 50 Types by Retained Size\n\n| Rank | Type | Count | Self Size | Retained Size | Largest Instance |\n",
    "|-----:|------|------:|----------:|--------------:|-----------------:|\n",
    ...sorted.slice(0, 50).map((s, i) => row(i + 1, code(s.name), s.count, bytes(s.size), bytes(s.retained), bytes(s.largest))),
    "\n## Top 50 Largest Objects\n\nObjects that retain the most memory (potential memory leak sources):\n\n",
    "| Rank | ID | Type | Self Size | Retained Size | Out-Edges | In-Edges |\n",
    "|-----:|---:|------|----------:|--------------:|----------:|---------:|\n",
    ...largest.slice(0, 50).map((n, i) => row(i + 1, n.id, code(n.type), bytes(n.size), bytes(n.retained), n.out.length, n.in.length)),
    "\n## Retainer Chains\n\nHow the top 20 largest objects are kept alive (path from GC root to object):\n\n",
    ...largest.slice(0, 20).flatMap((n, i) => [
      `### ${i + 1}. Object #${n.id} - ${code(n.type)} (${bytes(n.retained)} retained)\n\n`,
      `\`\`\`\n${chainTo(n)}\`\`\`\n\n`,
    ]),
    "## GC Roots\n\nObjects directly held by the runtime (prevent garbage collection):\n\n",
    "| ID | Type | Size | Retained | Label |\n|---:|------|-----:|---------:|-------|\n",
    ...roots.slice(0, 100).map(n => row(n.id, code(n.type), bytes(n.size), bytes(n.retained), escaped(n.label.slice(0, 50)))),
    roots.length > 100 ? `\n*... and ${roots.length - 100} more GC roots*\n` : "",
    "\n## All Objects\n\n",
    folded(
      `${nodes.length} objects (searchable with grep)`,
      "| ID | Type | Size | Retained | Flags | Label |\n|---:|------|-----:|---------:|-------|-------|\n",
      nodes.map(n => {
        const flags = (n.isRoot ? "gcroot=1 " : "") + (n.isInternal ? "internal=1" : "");
        return row(n.id, code(n.type), n.size, n.retained, flags, escaped(shortened(n.label, 40)));
      }),
    ),
    "## All Edges\n\n",
    folded(
      `${edges.length} edges (object reference graph)`,
      "| From | To | Type | Name |\n|-----:|---:|------|------|\n",
      edges.map(e => row(e.from.id, e.to.id, e.kind, escaped(e.name))),
    ),
    "## String Values\n\nString objects (useful for identifying leak sources by content):\n\n",
    folded(
      "string values",
      "| ID | Size | Value |\n|---:|-----:|-------|\n",
      nodes.filter(n => /^[sS]tring$/.test(n.type)).map(n => row(n.id, n.size, n.label && code(shortened(n.label, 100)))),
    ),
    "## Complete Type Statistics\n\n",
    folded(
      `all ${sorted.length} types`,
      "| Type | Count | Self Size | Retained Size | Largest ID |\n|------|------:|----------:|--------------:|-----------:|\n",
      sorted.map(s => row(code(s.name), s.count, s.size, s.retained, s.largestId)),
    ),
    "## Property Names\n\n",
    folded(
      `all ${edgeNames.length} property/variable names`,
      "| Index | Name |\n|------:|------|\n",
      edgeNames.map((name, i) => name && row(i, code(name))),
    ),
    "---\n\n*End of heap profile*\n",
  ].join("");
};
