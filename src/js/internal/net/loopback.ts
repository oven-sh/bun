// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/net.js#L96
function isLoopback(host: string): boolean {
  const hostLower = host.toLowerCase();
  return (
    hostLower === "localhost" ||
    hostLower.startsWith("127.") ||
    hostLower === "::1" ||
    hostLower === "0:0:0:0:0:0:0:1" ||
    hostLower === "[::1]" ||
    hostLower === "[0:0:0:0:0:0:0:1]"
  );
}

export default { isLoopback };
