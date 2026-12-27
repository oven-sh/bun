# bun-plugin-solidjs

Compile Solid 2 JSX and TSX with Bun. The plugin treats local `.jsx` and `.tsx`
files as Solid code. Use it in projects that use Solid for all JSX.

## Build

Install `solid-js`, `@solidjs/web` and `bun-plugin-solidjs` in your project.
The plugin uses the Solid compiler for the JSX transform. Bun handles
TypeScript and bundling.

```ts
import solid from "bun-plugin-solidjs";

await Bun.build({
  entrypoints: ["./client.tsx"],
  outdir: "./dist",
  target: "browser",
  plugins: [solid],
});
```

Use `target: "bun"` or `target: "node"` for server rendering. The plugin
enables hydration on both sides. In a server build that imports HTML, scripts
loaded by that HTML compile for the browser. Registering the plugin with
`Bun.plugin(solid)` in a runtime preload compiles imports for server rendering.

### Dependencies

By default, the plugin skips `node_modules`. Some libraries ship browser code
as their default export and JSX under the `solid` export condition. For these
libraries, enable `includeDependencies` in both builds.

```ts
import { SolidPlugin } from "bun-plugin-solidjs";

await Bun.build({
  entrypoints: ["./server.tsx"],
  target: "bun",
  plugins: [SolidPlugin({ includeDependencies: true })],
});
```

This adds `solid` to the export conditions in `Bun.build` and compiles **all**
JSX and TSX under `node_modules` as Solid. Use it only when those dependencies
use Solid. Refresh runs only on local browser modules.

## Development server

To enable Solid Refresh, create a plugin file for your development server.

```ts
// solid-dev.ts
import { SolidPlugin } from "bun-plugin-solidjs";

export default SolidPlugin({ hmr: true });
```

Register the file in your development `bunfig.toml`.

```toml
[serve.static]
plugins = ["./solid-dev.ts"]
```

Serve an HTML entry point with Bun's development server. Editing a child can
preserve its parent's state. Editing the component that owns the state can
reset it. Use the default plugin for production builds.

Solid's experimental refresh transform targets Vite and webpack. Bun requires
direct access to `import.meta.hot`. The plugin adapts the generated Vite
footer and pins the compiler version that emits it.

## Source maps

Bun maps a bundle back to the code returned by `onLoad`. To trace positions
back to your source, enable both maps and pass each linked map through
`composeSourceMap`. Keep `sourcesContent` enabled. Source maps contain your code.

```ts
import { SolidPlugin, composeSourceMap } from "bun-plugin-solidjs";

const result = await Bun.build({
  entrypoints: ["./client.tsx"],
  outdir: "./dist",
  sourcemap: "linked",
  plugins: [SolidPlugin({ sourceMap: true })],
});

for (const output of result.outputs) {
  if (output.kind === "sourcemap") {
    await Bun.write(
      output.path,
      JSON.stringify(composeSourceMap(await output.json())),
    );
  }
}
```

The helper rewrites the map on disk when you call it as shown above.
Bun's development server serves its own maps. The plugin alone leaves those
maps pointing at the compiler output.
