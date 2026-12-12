import { WebTransport } from '../src/http3/webtransport';
import http from 'http';
import { once } from 'events';

/**
 * Mock HTTP/3 server that speaks a minimal subset of the WebTransport protocol.
 * For the purpose of unit testing we simulate the behaviour over plain TCP
 * because the actual QUIC implementation lives in native code. The mock
 * provides the same async API surface that the TypeScript wrapper expects.
 */
class MockWebTransportServer {
  private server: http.Server;
  private port: number;
  private connections: Set<any> = new Set();

  constructor(port: number) {
    this.port = port;
    this.server = http.createServer();
    this.server.on('upgrade', (req, socket, head) => {
      // Accept any upgrade request as a WebTransport session.
      socket.write('HTTP/1.1 101 Switching Protocols\r\n' +
        'Connection: Upgrade\r\n' +
        'Upgrade: webtransport\r\n\r\n');
      this.connections.add(socket);
      // Echo any data back to the client.
      socket.on('data', (data) => {
        // Simple protocol: first byte indicates stream id, rest is payload.
        const streamId = data[0];
        const payload = data.slice(1);
        // Echo back with same stream id.
        const response = Buffer.concat([Buffer.from([streamId]), payload]);
        socket.write(response);
      });
      socket.on('close', () => this.connections.delete(socket));
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(this.port, resolve));
  }

  async stop(): Promise<void> {
    for (const conn of this.connections) conn.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

/** Helper to create a WebTransport client pointing at the mock server. */
function createClient(port: number): WebTransport {
  // The WebTransport constructor expects a URL string.
  return new WebTransport(`https://localhost:${port}`);
}

describe('WebTransport (mocked over TCP)', () => {
  const PORT = 8443;
  let server: MockWebTransportServer;

  beforeAll(async () => {
    server = new MockWebTransportServer(PORT);
    await server.start();
  });

  afterAll(async () => {
    await server.stop();
  });

  test('establishes a connection successfully', async () => {
    const client = createClient(PORT);
    await expect(client.ready).resolves.toBeUndefined();
    await client.close();
  });

  test('opens a bidirectional stream and echoes data', async () => {
    const client = createClient(PORT);
    await client.ready;
    const stream = await client.createBidirectionalStream();
    const message = Buffer.from('hello world');
    await stream.write(message);
    const echoed = await once(stream, 'data');
    expect(echoed[0]).toEqual(message);
    await stream.close();
    await client.close();
  });

  test('handles server‑initiated stream closure gracefully', async () => {
    const client = createClient(PORT);
    await client.ready;
    const stream = await client.createBidirectionalStream();
    // Simulate server closing the underlying socket.
    (client as any).socket.destroy();
    await expect(stream.read()).rejects.toThrow();
    await client.close();
  });

  test('rejects invalid URL scheme', async () => {
    // @ts-ignore – intentionally passing a bad URL.
    const client = new WebTransport('http://example.com');
    await expect(client.ready).rejects.toThrow('WebTransport only supports https scheme');
  });

  test('propagates errors from failed handshake', async () => {
    // Stop the server to force a connection error.
    await server.stop();
    const client = createClient(PORT);
    await expect(client.ready).rejects.toThrow();
    // Restart for remaining tests.
    server = new MockWebTransportServer(PORT);
    await server.start();
  });
});
