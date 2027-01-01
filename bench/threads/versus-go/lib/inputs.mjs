// Derives the inputs from the TypeScript files of a checkout of VS Code.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const identifier = /[A-Za-z_$][\w$]*/g;
const declaration =
  /^(?:(?:export |declare |abstract |async |const )*(?:class|interface|function|enum|type|namespace|const|let) ([\w$]+)|\t(?:public |private |protected |static |override |readonly |async |get |set )*(?!(?:if|for|while|switch|return)\b)([\w$]+)\??[(<:])/gm;

// A node is a declaration or a class member. It has an edge to each one that it names, looked up in its own file and then in the
// files that it imports. An edge costs more the longer its target is. Layout: node count, edge offsets, (target, cost) pairs.
function referenceGraph(texts) {
  const nodes = [];
  const scopes = new Map();
  for (const [path, text] of texts) {
    const scope = new Map();
    const imports = Array.from(text.matchAll(/ from '(\.[^']*)\.js'/g), match => join(path, "..", `${match[1]}.ts`));
    const matches = [...text.matchAll(declaration)];
    matches.forEach((match, i) => {
      scope.set(match[1] ?? match[2], nodes.length);
      nodes.push({ visible: [path, ...imports], body: text.slice(match.index, matches[i + 1]?.index) });
    });
    scopes.set(path, scope);
  }
  const offsets = [0];
  const edges = [];
  nodes.forEach(({ visible, body }, id) => {
    const chain = visible.map(path => scopes.get(path)).filter(Boolean);
    for (const name of new Set(body.match(identifier))) {
      const to = chain.find(scope => scope.has(name))?.get(name);
      if (to !== undefined && to !== id) edges.push(to, Math.ceil(Math.sqrt(nodes[to].body.length)));
    }
    offsets.push(edges.length);
  });
  return Int32Array.from([nodes.length].concat(offsets, edges));
}

export function writeInputs(corpus, directory) {
  const paths = [...new Bun.Glob("src/**/*.ts").scanSync({ cwd: corpus, absolute: true })].sort();
  if (paths.length < 8000) throw new Error(`${corpus}/src has ${paths.length} TypeScript files, and 8000 are needed`);
  const texts = new Map(paths.map(path => [path, readFileSync(path, "latin1")]));
  const words = new Set();
  for (const text of texts.values())
    for (const word of text.match(identifier) ?? []) if (word.length >= 4 && word.length <= 40) words.add(word);

  const unfinished = `${directory}.${process.pid}`;
  mkdirSync(unfinished, { recursive: true });
  try {
    writeFileSync(join(unfinished, "files.txt"), paths.join("\n"));
    writeFileSync(join(unfinished, "words.txt"), [...words].sort().join("\n"));
    writeFileSync(join(unfinished, "graph.bin"), referenceGraph(texts));
    renameSync(unfinished, directory);
  } catch (error) {
    // Another run got there first.
    if (error.code !== "ENOTEMPTY") throw error;
  } finally {
    rmSync(unfinished, { recursive: true, force: true });
  }
}
