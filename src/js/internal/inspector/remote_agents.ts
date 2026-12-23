// Runs on the inspected thread: gives clients on other threads the domains that node:inspector implements.
const { Session } = require("node:inspector");
const { broadcast } = $cpp("BunDebugger.cpp", "Bun::createInspectorThreadsBinding");

const sessions = new Map<number, any>();

function toProtocolError({ message }: Error) {
  const match = /^Inspector error (-?\d+): (.*)$/s.exec(message);
  return match ? { code: +match[1], message: match[2] } : { code: -32000, message };
}

export default function dispatch(message: string) {
  const { client, id, method, params } = JSON.parse(message);
  let session = sessions.$get(client);
  if (method === undefined) {
    sessions.$delete(client);
    session?.disconnect();
    return;
  }
  if (session === undefined) {
    session = new Session();
    session.connect();
    session.on("inspectorNotification", event =>
      broadcast(JSON.stringify({ method: "Bun.agentEvent", params: { client, event } })),
    );
    sessions.$set(client, session);
  }
  session.post(method, params, (error, result) =>
    broadcast(JSON.stringify(error ? { id, error: toProtocolError(error) } : { id, result })),
  );
}
