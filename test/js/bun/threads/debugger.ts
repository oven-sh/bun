export async function read(stream: ReadableStream<Uint8Array>, pattern: RegExp) {
  let text = "";
  for await (const chunk of stream.values({ preventCancel: true })) {
    const match = pattern.exec((text += Buffer.from(chunk)));
    if (match) return match[0];
  }
  throw new Error(`No ${pattern} in: ${text}`);
}

export async function attachDebugger(url: string) {
  const socket = new WebSocket(url);
  const waiters = new Map<number | string, (message: any) => void>();
  const closed = new Promise<never>((_, reject) => (socket.onclose = () => reject(new Error("The socket closed"))));
  const receive = (key: number | string) => Promise.race([new Promise<any>(r => waiters.set(key, r)), closed]);
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiters.get(message.id ?? message.method)?.(message.result ?? message.params);
  };
  let id = 0;
  function send(method: string, params = {}) {
    socket.send(JSON.stringify({ id: ++id, method, params }));
    return receive(id);
  }
  await Promise.race([new Promise(resolve => (socket.onopen = resolve)), closed]);
  return { send, receive };
}
