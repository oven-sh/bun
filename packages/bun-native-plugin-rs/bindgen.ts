// Writes src/sys.rs from ../bun-native-bundler-plugin-api/bundler_plugin.h with bindgen (`cargo install bindgen-cli`).
// The loader gets no generated type: `BunLoader` in src/lib.rs is one byte, which holds every value that Bun can send.
const types = "BunLogLevel|BunLogOptions|OnBeforeParseArguments|OnBeforeParseResult";
await Bun.$`bindgen wrapper.h --rustified-enum BunLogLevel --allowlist-type ${types} --raw-line ${"pub use crate::BunLoader;"} --no-layout-tests -o src/sys.rs -- -I..`.cwd(
  import.meta.dir,
);
