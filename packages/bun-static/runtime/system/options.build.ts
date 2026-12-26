/** The options of Bun that hold without the engine. Any other in BUN_OPTIONS starts it, and none can be built in. */
export const OPTIONS = [
  // Native code or the library reads these.
  ...["--use-system-ca", "--use-openssl-ca", "--use-bundled-ca", "--dns-result-order", "--max-http-header-size"],
  ...["--tls-min-v1.0", "--tls-min-v1.1", "--tls-min-v1.2", "--tls-min-v1.3", "--tls-max-v1.2", "--tls-max-v1.3"],
  // A static Buffer is always cleared.
  "--zero-fill-buffers",
  // These are about what only the engine does.
  ...["--smol", "--no-install", "--install", "--no-env-file", "--no-addons", "--no-ffi-cc"],
  "--disallow-code-generation-from-strings",
];

export const data = { options: OPTIONS };
