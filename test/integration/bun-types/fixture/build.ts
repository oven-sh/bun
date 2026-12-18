import { expectAssignable, expectType } from "./utilities";

Bun.build({
  entrypoints: ["hey"],
  splitting: false,
});

// Build.CompileTarget should accept SIMD variants (issue #26247)
expectAssignable<Bun.Build.CompileTarget>("bun-linux-x64-modern");
expectAssignable<Bun.Build.CompileTarget>("bun-linux-x64-baseline");
expectAssignable<Bun.Build.CompileTarget>("bun-linux-arm64-modern");
expectAssignable<Bun.Build.CompileTarget>("bun-linux-arm64-baseline");
expectAssignable<Bun.Build.CompileTarget>("bun-linux-x64-modern-glibc");
expectAssignable<Bun.Build.CompileTarget>("bun-linux-x64-modern-musl");
expectAssignable<Bun.Build.CompileTarget>("bun-darwin-x64-modern");
expectAssignable<Bun.Build.CompileTarget>("bun-darwin-arm64-baseline");
expectAssignable<Bun.Build.CompileTarget>("bun-windows-x64-modern");

Bun.build({
  entrypoints: ["hey"],
  splitting: false,
  compile: {},
});

Bun.build({ entrypoints: ["hey"], check: true });
Bun.build({ entrypoints: ["hey"], check: {} });
Bun.build({ entrypoints: ["hey"], check: { runExternalCode: true } });
// @ts-expect-error
Bun.build({ entrypoints: ["hey"], check: { runExternalCode: "yes" } });

Bun.build({
  entrypoints: ["hey"],
  compile: { aot: true, explain: ["guards", "guards-json"] },
});

Bun.build({
  entrypoints: ["hey"],
  compile: { aot: true, explain: "guards-json" },
});

Bun.build({
  entrypoints: ["hey"],
  compile: { aot: true, explain: ["allocations", "guards", "forms", "statistics"] },
});

Bun.build({
  entrypoints: ["hey"],
  compile: { aot: true, aotHarden: ["proof-checks"] },
});

Bun.build({
  entrypoints: ["hey"],
  compile: { aot: true, aotHarden: "proof-checks,bounds-checks" },
});

Bun.build({
  entrypoints: ["hey"],
  // @ts-expect-error
  compile: { aot: true, explain: "decline" },
});

Bun.build({
  entrypoints: ["hey"],
  // @ts-expect-error
  compile: { aot: true, aotTypeErrors: "warn" },
});

Bun.build({
  entrypoints: ["hey"],
  plugins: [
    {
      name: "my-terrible-plugin",
      setup(build) {
        expectType(build).is<Bun.PluginBuilder>();

        build.onResolve({ filter: /^hey$/ }, args => {
          expectType(args).is<Bun.OnResolveArgs>();

          return { path: args.path };
        });

        build.onLoad({ filter: /^hey$/ }, args => {
          expectType(args).is<Bun.OnLoadArgs>();

          return { contents: "hey", loader: "js" };
        });

        build.onStart(() => {});

        build.onEnd(result => {
          expectType(result).is<Bun.BuildOutput>();
          expectType(result.success).is<boolean>();
          expectType(result.outputs).is<Bun.BuildArtifact[]>();
          expectType(result.logs).is<Array<BuildMessage | ResolveMessage>>();
        });

        build.onBeforeParse(
          {
            namespace: "file",
            filter: /\.tsx$/,
          },
          {
            napiModule: {},
            symbol: "replace_foo_with_bar",
            // external: myNativeAddon.getSharedState()
          },
        );
      },
    },
  ],
});

declare const builder: Bun.PluginBuilder;
builder
  .onStart(() => ({ warnings: [{ text: "a" }] }))
  .onResolve({ filter: /a/ }, () => ({ external: true }))
  .onResolve({ filter: /b/ }, ({ kind, resolveDir }) => builder.resolve("c", { kind, resolveDir }))
  .onLoad({ filter: /a/ }, async () => ({ errors: [{ text: "a" }] }))
  .onEnd(() => ({ errors: [{ text: "a" }] }));

async function callPlugin(onResolve: Bun.OnResolveCallback, onLoad: Bun.OnLoadCallback, metafile: Bun.BuildMetafile) {
  for (const { path, kind } of metafile.outputs.a!.imports) {
    const resolved = await onResolve({ path, kind, importer: "", namespace: "file", resolveDir: "" });
    const loaded = await onLoad({ path: resolved!.path, namespace: "file", loader: "js", defer: async () => {} });
    loaded satisfies Bun.OnLoadResult;
  }
}

declare const compiled: { contents: string; warnings: { code: string; message: string }[] };
builder
  .onLoad({ filter: /a/ }, () => compiled)
  .onLoad({ filter: /b/ }, () => ({ contents: "", warnings: ["a"], errors: [new Error("b")] }));
declare const diagnostics: { text: string; message: string | null }[];
builder.onLoad({ filter: /a/ }, () => ({ contents: "", warnings: diagnostics }));
declare const loadResult: Bun.OnLoadResultSourceCode;
loadResult.warnings?.push({ text: "a" });
builder.resolve("a", { kind: "entry-point" }).then(({ errors }) => errors.map(error => error.text));

declare const resolveResult: Bun.OnResolveResult;
resolveResult satisfies { path?: string; errors?: { text?: string }[]; warnings?: { text?: string }[] };
resolveResult.errors?.map(error => error.notes?.map(note => note.text));
resolveResult.errors?.map((error): string | undefined => error.message);
interface ResolvedAndLoaded extends Bun.OnResolveResult, Bun.OnLoadResultSourceCode {
  id: string;
}

declare const messages: { errors: unknown[]; warnings: readonly string[] };
builder
  .onStart(() => messages)
  .onResolve({ filter: /a/ }, ({ path }) => ({ path, ...messages }))
  .onLoad({ filter: /a/ }, async () => ({ contents: "", loader: "js", ...messages }))
  .onLoad({ filter: /b/ }, () => messages)
  .onEnd(() => messages);
// @ts-expect-error
builder.onResolve({ filter: /a/ }, () => ({ errors: { text: "a" } }));
