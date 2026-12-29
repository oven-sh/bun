import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import { forceSimulation, forceManyBody, forceLink, forceCollide } from "d3-force";
const nodes = Array.from({ length: 2000 }, (_, id) => ({ id })), links = nodes.slice(1).map(n => ({ source: n.id, target: rand(n.id) })); start(); forceSimulation(nodes).force("a", forceManyBody()).force("b", forceLink(links)).force("c", forceCollide(4)).stop().tick(70); done(nodes[5].x.toFixed(2));
