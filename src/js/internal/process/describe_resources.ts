// What --process-timeout says keeps the event loop alive.
const { getActiveHandles, getActiveResourcesInfo, getHandleName } = require("internal/process/active_resources");

function endpoint(address: string, port: number) {
  return address.includes(":") ? `[${address}]:${port}` : `${address}:${port}`;
}

function describeHandle(name: string, owner: any) {
  switch (name) {
    case "TCPServerWrap":
    case "UDPWrap": {
      const { address, port } = owner.address();
      return `${name === "UDPWrap" ? "bound to" : "listening on"} ${endpoint(address, port)}`;
    }
    case "TCPSocketWrap":
      if (owner.remoteAddress === undefined) return;
      return `${endpoint(owner.localAddress, owner.localPort)} -> ${endpoint(owner.remoteAddress, owner.remotePort)}`;
    case "ProcessWrap":
      return `pid ${owner.pid}`;
  }
}

function describeResources(workers: string[], hasReferencedHandles: boolean) {
  const details = new Map<string, (string | undefined)[]>();
  for (const owner of getActiveHandles()) {
    const name = getHandleName(owner)!;
    let text: string | undefined;
    try {
      text = describeHandle(name, owner);
    } catch {}
    details.getOrInsert(name, []).push(text);
  }

  const counts = new Map<string, number>();
  for (const name of getActiveResourcesInfo()) {
    const text = details.get(name)?.shift();
    const line = text === undefined ? name : `${name} (${text})`;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  for (const line of workers) counts.set(line, 1);
  // What Bun's own APIs open has no name here.
  if (counts.size === 0) return hasReferencedHandles ? "" : "No resources keeping the event loop alive were found.\n";
  let text = "Resources keeping the event loop alive:\n";
  for (const [line, count] of counts) text += `    ${line}${count > 1 ? ` x${count}` : ""}\n`;
  return text;
}

export default describeResources;
