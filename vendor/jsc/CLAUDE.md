@README.md

- Build and test with `bun run jsc:build:debug` and `bun run jsc:test`, not with WebKit's scripts or CMake.
- Every line that differs from upstream can conflict in the next merge. Follow WebKit's style, reformat nothing, and put what only Bun wants behind `USE(BUN_JSC_ADDITIONS)`.
- The version of ICU is written in `icu/source.json` and nowhere else.
- `Source/JavaScriptCore/aot` has a `README.md`, and its tools are in `Tools/Scripts/aot`.
  - Nothing that its generators write is checked in.
  - It is compiled as unified sources: what a source declares at namespace scope needs a name that nothing else in `aot/` has, and no source has `using namespace` at namespace scope.
  - An `.ir` test that names an entry of Bun's table of built-ins goes in Bun's `test/aot/engine-tests`. No test includes `AOTBuiltinTableArrays.h`.
