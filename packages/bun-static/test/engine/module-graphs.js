// A store and a graph are both kept, whichever is entered first.
import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();
const server = Bun.serve({ port: 0, fetch: request => void server.upgrade(request), websocket: { message() {} } });
const graph = new Bun.ModuleGraph();
const state = () => [storage.getStore(), Bun.ModuleGraph.current === graph];
const ways = [
  f => graph.run(() => storage.run("inner", f)),
  f => storage.run("outer", () => graph.run(f)),
  f => storage.run("outer", () => graph.run(() => storage.run("inner", f))),
  f => storage.run("outer", () => graph.run(() => storage.exit(f))),
  f => graph.run(f),
  f => storage.run("alone", f),
];
function statesIn(enter) {
  const states = [];
  const socket = enter(() => (states.push(state()), new WebSocket(`ws://127.0.0.1:${server.port}`)));
  states.push(state());
  socket.onopen = () => (states.push(state()), socket.close());
  return new Promise(resolve => (socket.onclose = () => resolve([...states, state()])));
}
for (const states of await Promise.all(ways.map(statesIn))) console.log(JSON.stringify(states));
graph.dispose();
server.stop(true);
