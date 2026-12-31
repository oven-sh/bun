import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { itBundled } from "../expectBundled";

describe("css", () => {
  itBundled("css-module/GlobalPseudoFunction", {
    files: {
      "index.module.css": /* css */ `
      :global(.foo) {
        color: red;
      }
      `,
    },
    outdir: "/out",
    entryPoints: ["/index.module.css"],
    onAfterBundle(api) {
      api.expectFile("/out/index.module.css").toEqualIgnoringWhitespace(`
      /* index.module.css */
      .foo {
        color: red;
      }
      `);
    },
  });

  itBundled("css-module/BundleTwoFilesWithoutCodeSplitting", {
    files: {
      "/foo-entry.js": `
        import styles from './common.module.css'
        console.log(styles)
      `,
      "/bar-entry.js": `
        import styles from './common.module.css'
        console.log(styles)
      `,
      "/common.module.css": `.baz { color: red }`,
    },
    entryPoints: ["/foo-entry.js", "/bar-entry.js"],
    outdir: "/out",

    onAfterBundle(api) {
      api.expectFile("/out/foo-entry.js").toMatchInlineSnapshot(`
        "// common.module.css
        var common_module_default = {
          baz: "baz_I7o34g"
        };

        // foo-entry.js
        console.log(common_module_default);
        "
      `);
      api.expectFile("/out/bar-entry.js").toMatchInlineSnapshot(`
        "// common.module.css
        var common_module_default = {
          baz: "baz_I7o34g"
        };

        // bar-entry.js
        console.log(common_module_default);
        "
      `);
    },
  });

  itBundled("css-module/BundleTwoFilesWithCodeSplitting", {
    files: {
      "/foo-entry.js": `
        import styles from './common.module.css'
        console.log(styles)
      `,
      "/bar-entry.js": `
        import styles from './common.module.css'
        console.log(styles)
      `,
      "/common.module.css": `.baz { color: red }`,
    },
    entryPoints: ["/foo-entry.js", "/bar-entry.js"],
    splitting: true,
    outdir: "/out",
    run: ["foo", "bar"].map(name => ({ file: `/out/${name}-entry.js`, stdout: `{\n  baz: "baz_I7o34g",\n}` })),
    onAfterBundle(api) {
      const scripts = readdirSync(api.outdir).filter(name => name.endsWith(".js"));
      expect(scripts.sort()).toEqual(["bar-entry.js", "foo-entry.js"]);
    },
  });

  for (const minifyIdentifiers of [false, true]) {
    const suffix = minifyIdentifiers ? "Minified" : "";
    itBundled(`css-module/SharedModuleKeepsTheOrderOfSideEffects${suffix}`, {
      files: {
        "/a.js": `import "./setup.js"; import "./widget.js";`,
        "/b.js": `import "./setup.js"; import "./widget.js";`,
        "/c.js": `import "./widget.js";`,
        "/setup.js": `import styles from "./common.module.css"; console.log("setup", styles.baz);`,
        "/widget.js": `import { baz } from "./common.module.css"; console.log("widget", baz);`,
        "/common.module.css": `.baz { color: red }`,
      },
      entryPoints: ["/a.js", "/b.js", "/c.js"],
      splitting: true,
      minifyIdentifiers,
      outdir: "/out",
      run: { file: "/out/a.js", stdout: "setup baz_I7o34g\nwidget baz_I7o34g" },
    });

    itBundled(`css-module/SharedModuleStaysOutOfTheEntryChunk${suffix}`, {
      files: {
        "/entry.js": `import { show } from "./lib.js"; import("./a.js").then(() => import("./b.js")); show("entry");`,
        "/lib.js": `export const show = console.log; globalThis.padding = "${Buffer.alloc(4096, "x")}";`,
        "/a.js": `import { show } from "./lib.js"; import styles from "./common.module.css"; show(styles.baz);`,
        "/b.js": `import { show } from "./lib.js"; import styles from "./common.module.css"; show(styles.baz);`,
        "/common.module.css": `.baz { color: red }`,
      },
      splitting: true,
      minifyIdentifiers,
      minChunkSize: 16384,
      outdir: "/out",
      run: { file: "/out/entry.js", stdout: "entry\nbaz_I7o34g\nbaz_I7o34g" },
      onAfterBundle(api) {
        const scripts = readdirSync(api.outdir).filter(name => name.endsWith(".js"));
        const withNames = scripts.filter(name => api.readFile(`/out/${name}`).includes("baz_I7o34g"));
        expect(withNames.map(name => name.split("-")[0]).sort()).toEqual(["a", "b"]);
      },
    });

    itBundled(`css-module/SharedModuleIsCopiedByName${suffix}`, {
      files: {
        "/all.js": `import styles from "./common.module.css"; console.log(Object.values(styles).join());`,
        "/named.js": `import { one, three } from "./common.module.css"; var two = [2]; console.log(one, ...two, three);`,
        "/member.js": `import * as styles from "./common.module.css"; console.log(styles.two);`,
        "/composed.js": `import { four } from "./again.js"; console.log(four);`,
        "/again.js": `export { one, four } from "./common.module.css";`,
        "/common.module.css": `.one { top: 0 } .two { left: 0 } .three { right: 0 } .four { composes: two }`,
      },
      entryPoints: ["/all.js", "/named.js", "/member.js", "/composed.js"],
      splitting: true,
      minifyIdentifiers,
      outdir: "/out",
      run: [
        { file: "/out/all.js", stdout: "one_I7o34g,two_I7o34g,three_I7o34g,two_I7o34g four_I7o34g" },
        { file: "/out/named.js", stdout: "one_I7o34g 2 three_I7o34g" },
        { file: "/out/member.js", stdout: "two_I7o34g" },
        { file: "/out/composed.js", stdout: "two_I7o34g four_I7o34g" },
      ],
      onAfterBundle(api) {
        const classesIn = (name: string) => api.readFile(`/out/${name}.js`).match(/\w+(?=_I7o34g)/g);
        expect(["named", "member", "composed"].map(classesIn)).toEqual([["one", "three"], ["two"], ["two", "four"]]);
        if (!minifyIdentifiers) api.expectFile("/out/named.js").toContain("var two = [2];");
      },
    });

    itBundled(`css-module/SharedModuleExportedByAnImportedEntryPoint${suffix}`, {
      files: {
        "/a.js": `export { default as styles } from "./common.module.css"; console.log("a");`,
        "/b.js": `import { styles } from "./a.js"; console.log(styles.baz);`,
        "/common.module.css": `.baz { color: red }`,
      },
      runtimeFiles: {
        "/test.js": `import { styles } from "./out/a.js"; import "./out/b.js"; console.log(styles.baz);`,
      },
      entryPoints: ["/a.js", "/b.js"],
      splitting: true,
      minifyIdentifiers,
      outdir: "/out",
      run: { file: "/test.js", stdout: "a\nbaz_I7o34g\nbaz_I7o34g" },
    });
  }

  for (const [mode, options] of Object.entries({
    "": {},
    Minified: { minifyIdentifiers: true, minifySyntax: true },
    CommonJS: { format: "cjs" },
    Splitting: { splitting: true },
  } as const)) {
    for (const [name, entry] of Object.entries({
      Namespace: `import * as ns from "./common.module.css"; show({ ...ns }, { ...ns }.default);`,
      ReExport: `import * as ns from "./again.js"; show({ ...ns }, { ...ns.all });`,
      Require: `import styles from "./common.module.css"; show(require("./common.module.css"), styles);`,
      DynamicImport: `import("./common.module.css").then(ns => show(ns, ns.default));`,
      WrappedImporter: `const ns = require("./again.js"); show(ns, ns.all);`,
    })) {
      itBundled(`css-module/${name}${mode}`, {
        ...options,
        files: {
          "/entry.js": `${entry} function show(a, b) { console.log(a.baz, b.baz); }`,
          "/again.js": `export { baz } from "./common.module.css"; export * as all from "./common.module.css";`,
          "/common.module.css": `.baz { color: red }`,
        },
        outdir: "/out",
        run: { file: "/out/entry.js", stdout: "baz_I7o34g baz_I7o34g" },
        onAfterBundle: api => api.expectFile("/out/entry.css").toContain(".baz_I7o34g"),
      });
    }
  }

  for (const [loader, extension, css, exports] of [
    ["local-css", ".css", ".a_H .b .c_H{animation:1s d_H}@keyframes d_H{}", { a: "a_H", c: "c_H", d: "d_H" }],
    ["global-css", ".module.css", ".a .b .c_H{animation:1s d}@keyframes d{}", { c: "c_H" }],
  ] as const) {
    const unhash = (text: string) => text.replace(/_[\w-]{6}/g, "_H").trim();
    const contents = `.a :global(.b) :local(.c) { animation: 1s d } @keyframes d {}`;
    const files = {
      "/entry.js": `import styles from "./styles${extension}"; console.log(JSON.stringify(styles));`,
      [`/styles${extension}`]: contents,
    };
    const plugin: Bun.BunPlugin = {
      name: loader,
      setup: build => void build.onLoad({ filter: /\.css$/ }, () => ({ contents, loader })),
    };
    for (const [name, options] of Object.entries({
      cli: { backend: "cli" as const, loader: { [extension]: loader } },
      api: { backend: "api" as const, loader: { [extension]: loader } },
      plugin: { backend: "api" as const, plugins: [plugin] },
    })) {
      itBundled(`css-module/loader-${loader}-${name}`, {
        ...options,
        files,
        outdir: "/out",
        minifyWhitespace: true,
        onAfterBundle: api => expect(unhash(api.readFile("/out/entry.css"))).toBe(css),
        run: { file: "/out/entry.js", validate: ({ stdout }) => expect(JSON.parse(unhash(stdout))).toEqual(exports) },
      });
    }

    test.concurrent.each([
      ["bun run", ["run"], "entry.js", JSON.stringify(exports)],
      ["--no-bundle", ["build", "--no-bundle", "--minify-whitespace"], `styles${extension}`, css],
    ])(`${loader} with %s`, async (_, command, file, expected) => {
      using dir = tempDir("css-module-loader", { "entry.js": files["/entry.js"], [`styles${extension}`]: contents });
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...command, `--loader=${extension}:${loader}`, file],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: unhash(stdout), stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
    });
  }

  itBundled("css-module/StringExportNames", {
    files: {
      "/entry.js": `import * as ns from "./common.module.css"; import { "a-b" as ab } from "./common.module.css";
        console.log(ns["a-b"], { ...ns }["a-b"], ab);`,
      "/common.module.css": `.a-b { color: red }`,
    },
    outdir: "/out",
    run: { file: "/out/entry.js", stdout: "a-b_I7o34g a-b_I7o34g a-b_I7o34g" },
  });

  itBundled("css-module/DynamicImportOfAnEntryPoint", {
    files: {
      "/entry.js": `console.log((await import("./common.module.css")).baz, (await import("./plain.css")).default);`,
      "/common.module.css": `.baz { color: red }`,
      "/plain.css": `.plain { color: red }`,
    },
    entryPoints: ["/entry.js", "/common.module.css"],
    splitting: true,
    outdir: "/out",
    run: { file: "/out/entry.js", stdout: "baz_I7o34g {}" },
    onAfterBundle(api) {
      api.expectFile("/out/entry.js").not.toMatch(/import\("[^"]*\.css"\)/);
      api.expectFile("/out/common.module.css").toContain(".baz_I7o34g");
    },
  });

  test.concurrent("the metafile has one input for a style sheet that JavaScript imports", async () => {
    using dir = tempDir("css-module-metafile", {
      "entry.js": `console.log(require("./a.module.css"));`,
      "a.module.css": `.a{top:0}`,
    });
    const { metafile } = await Bun.build({ entrypoints: [join(String(dir), "entry.js")], metafile: true });
    const input = Object.keys(metafile!.inputs).find(path => path.endsWith("a.module.css"))!;
    expect(metafile!.inputs[input].bytes).toBe(9);
    expect(Object.values(metafile!.outputs).map(output => output.inputs[input]?.bytesInOutput > 0)).toEqual([
      true,
      true,
    ]);
  });

  for (const [name, imports] of Object.entries({
    "": `import { one, two } from "./common.module.css";`,
    OnlyInFile: `import { two } from "./common.module.css"; import { first as one } from "./other.js";`,
    OnlyInChunk: `import { two } from "./common.module.css"; const one = "one_I7o34g";`,
  })) {
    itBundled(`css-module/SharedModuleReadByEval${name}`, {
      files: {
        "/a.js": `${imports} console.log(one, eval("two")); export {};`,
        "/b.js": `import { two } from "./common.module.css"; console.log(two);`,
        "/other.js": `import { one } from "./common.module.css"; export const first = one;`,
        "/common.module.css": `.one { top: 0 } .two { left: 0 }`,
      },
      entryPoints: ["/a.js", "/b.js"],
      splitting: true,
      outdir: "/out",
      run: { file: "/out/a.js", stdout: "one_I7o34g two_I7o34g" },
    });
  }

  itBundled("css-module/SharedBareImportNeedsNoChunk", {
    files: {
      "/foo.js": `import "./common.module.css";`,
      "/bar.js": `import "./common.module.css";`,
      "/common.module.css": `.baz { color: red }`,
    },
    entryPoints: ["/foo.js", "/bar.js"],
    splitting: true,
    outdir: "/out",
    onAfterBundle(api) {
      const scripts = readdirSync(api.outdir).filter(name => name.endsWith(".js"));
      expect(scripts.sort()).toEqual(["bar.js", "foo.js"]);
    },
  });

  // https://github.com/oven-sh/bun/issues/18921
  // The `animation` shorthand and `animation-name` longhand must scope their
  // referenced `@keyframes` name to the SAME hashed name the keyframes rule
  // receives, otherwise the animation is broken.
  itBundled("css-module/AnimationNameScopedToKeyframes", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(styles.playAnim, styles.spin);
      `,
      "/styles.module.css": `
        .playAnim { animation: anim forwards ease-out 0.25s; }
        .spin { animation-name: rotate; }
        .quoted { animation-name: "anim"; }
        @keyframes anim { from { opacity: 0 } to { opacity: 1 } }
        @keyframes rotate { to { transform: rotate(360deg) } }
      `,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      const css = api.readFile("/out/entry.css");

      // Each @keyframes name is scoped (e.g. `anim_<hash>`), not left bare.
      const animKeyframes = css.match(/@keyframes\s+(anim_[A-Za-z0-9_-]+)\s*\{/);
      const rotateKeyframes = css.match(/@keyframes\s+(rotate_[A-Za-z0-9_-]+)\s*\{/);
      expect(animKeyframes, "@keyframes anim should be scoped").not.toBeNull();
      expect(rotateKeyframes, "@keyframes rotate should be scoped").not.toBeNull();

      // The `animation` shorthand references the SAME scoped keyframes name.
      const animShorthand = css.match(/animation:\s*([^;]+);/);
      expect(animShorthand, "animation shorthand should be present").not.toBeNull();
      expect(animShorthand![1]).toContain(animKeyframes![1]);

      // The `animation-name` longhand references the SAME scoped keyframes name.
      expect(css).toContain(`animation-name: ${rotateKeyframes![1]}`);

      // The quoted-string form scopes to the same hash as the ident form.
      expect(css).toContain(`animation-name: ${animKeyframes![1]}`);

      // The bare (unscoped) names must not survive as animation references.
      expect(css).not.toMatch(/animation:[^;]*\banim\b/);
      expect(css).not.toMatch(/animation-name:\s*rotate\b/);
    },
  });

  // The parser dedupes repeated class/id names through a borrowed lookup
  // (`add_symbol_for_name`); many references to the same names must all map
  // to a single hashed symbol each.
  itBundled("css-module/RepeatedClassAndIdReferences", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(JSON.stringify(styles));
      `,
      "/styles.module.css":
        Array.from({ length: 64 }, (_, i) => `.btn { z-index: ${i} }`).join("\n") +
        "\n#hero { color: red }\n" +
        Array.from({ length: 32 }, () => `#hero .btn { color: blue }`).join("\n"),
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      const js = api.readFile("/out/entry.js");
      const css = api.readFile("/out/entry.css");

      const btn = js.match(/btn:\s*"(btn_[A-Za-z0-9_-]+)"/);
      const hero = js.match(/hero:\s*"(hero_[A-Za-z0-9_-]+)"/);
      expect(btn).not.toBeNull();
      expect(hero).not.toBeNull();

      // Every `.btn` / `#hero` occurrence shares the same hashed name.
      const btnHashes = new Set([...css.matchAll(/\.btn_[A-Za-z0-9_-]+/g)].map(m => m[0]));
      const heroHashes = new Set([...css.matchAll(/#hero_[A-Za-z0-9_-]+/g)].map(m => m[0]));
      expect([...btnHashes]).toEqual([`.${btn![1]}`]);
      expect([...heroHashes]).toEqual([`#${hero![1]}`]);
      expect(css).not.toMatch(/\.btn\b[^_]/);
      expect(css).not.toMatch(/#hero\b[^_]/);
    },
  });

  // The name inside `::view-transition-group(name)` (and `-old`, `-new`,
  // `-image-pair`) is a custom ident. It must get the same module hash as the
  // `view-transition-name` / `view-transition-class` / `view-transition-group`
  // declarations, otherwise the selectors never match the elements.
  itBundled("css-module/ViewTransitionNamesScoped", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(styles.card);
      `,
      "/styles.module.css": `
        .card {
          view-transition-name: hero;
          view-transition-class: slide;
          view-transition-group: hero;
        }
        .page {
          view-transition-name: none;
          view-transition-class: none;
          view-transition-group: nearest;
        }
        ::view-transition-group(hero) { animation-duration: 1s }
        ::view-transition-image-pair(hero) { isolation: auto }
        ::view-transition-old(.slide) { opacity: 0 }
        ::view-transition-new(.slide) { opacity: 1 }
        ::view-transition-group(*) { animation-timing-function: linear }
      `,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      const css = api.readFile("/out/entry.css");
      const card = css.match(/\.card_([A-Za-z0-9_-]+)\s*\{/);
      expect(card, ".card should be scoped").not.toBeNull();
      const hash = card![1];

      expect(css).toEqualIgnoringWhitespace(`
        /* styles.module.css */
        .card_${hash} {
          view-transition-name: hero_${hash};
          view-transition-class: slide_${hash};
          view-transition-group: hero_${hash};
        }

        .page_${hash} {
          view-transition-name: none;
          view-transition-class: none;
          view-transition-group: nearest;
        }

        ::view-transition-group(hero_${hash}) {
          animation-duration: 1s;
        }

        ::view-transition-image-pair(hero_${hash}) {
          isolation: auto;
        }

        ::view-transition-old(.slide_${hash}) {
          opacity: 0;
        }

        ::view-transition-new(.slide_${hash}) {
          opacity: 1;
        }

        ::view-transition-group(*) {
          animation-timing-function: linear;
        }
      `);
    },
  });

  // A class used only inside a `::view-transition-*(.class)` selector is
  // hashed in the CSS, so it must also be in the exports object. Otherwise
  // JS cannot set `view-transition-class` to the hashed name.
  // https://github.com/oven-sh/bun/issues/42726
  itBundled("css-module/ViewTransitionClassExported", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(styles);
      `,
      "/styles.module.css": `
        ::view-transition-group(.overlay) { z-index: 100 }
        ::view-transition-image-pair(.pair) { isolation: auto }
        ::view-transition-old(.slide-out) { opacity: 0 }
        ::view-transition-new(.slide-in) { opacity: 1 }
        ::view-transition-group(hero) { animation-duration: 1s }
        .plain { color: red }
      `,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      const css = api.readFile("/out/entry.css");
      const plain = css.match(/\.plain_([A-Za-z0-9_-]+)\s*\{/);
      expect(plain, ".plain should be scoped").not.toBeNull();
      const hash = plain![1];

      expect(css).toEqualIgnoringWhitespace(`
        /* styles.module.css */
        ::view-transition-group(.overlay_${hash}) {
          z-index: 100;
        }

        ::view-transition-image-pair(.pair_${hash}) {
          isolation: auto;
        }

        ::view-transition-old(.slide-out_${hash}) {
          opacity: 0;
        }

        ::view-transition-new(.slide-in_${hash}) {
          opacity: 1;
        }

        ::view-transition-group(hero_${hash}) {
          animation-duration: 1s;
        }

        .plain_${hash} {
          color: red;
        }
      `);

      const js = api.readFile("/out/entry.js");
      expect(js).toEqualIgnoringWhitespace(`
        // styles.module.css
        var styles_module_default = {
          overlay: "overlay_${hash}",
          pair: "pair_${hash}",
          "slide-out": "slide-out_${hash}",
          "slide-in": "slide-in_${hash}",
          plain: "plain_${hash}"
        };

        // entry.js
        console.log(styles_module_default);
      `);
    },
  });

  // css-view-transitions-2 lets the argument combine a name (or `*`) with
  // classes, and chain classes. Every class is hashed and exported, the same
  // as the single `.class` form. The name is hashed like `view-transition-name`.
  itBundled("css-module/ViewTransitionNameAndClassesExported", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(styles);
      `,
      "/styles.module.css": `
        ::view-transition-group(hero.big) { top: 0 }
        ::view-transition-old(*.fade) { opacity: 0 }
        ::view-transition-new(.a.b) { opacity: 1 }
        ::view-transition-image-pair(photo.wide.tall) { isolation: auto }
        ::view-transition-group-children(hero.big.slow) { overflow: clip }
        .card { view-transition-name: hero; view-transition-class: big fade }
      `,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      const css = api.readFile("/out/entry.css");
      const card = css.match(/\.card_([A-Za-z0-9_-]+)\s*\{/);
      expect(card, ".card should be scoped").not.toBeNull();
      const hash = card![1];

      expect(css).toEqualIgnoringWhitespace(`
        /* styles.module.css */
        ::view-transition-group(hero_${hash}.big_${hash}) {
          top: 0;
        }

        ::view-transition-old(*.fade_${hash}) {
          opacity: 0;
        }

        ::view-transition-new(.a_${hash}.b_${hash}) {
          opacity: 1;
        }

        ::view-transition-image-pair(photo_${hash}.wide_${hash}.tall_${hash}) {
          isolation: auto;
        }

        ::view-transition-group-children(hero_${hash}.big_${hash}.slow_${hash}) {
          overflow: clip;
        }

        .card_${hash} {
          view-transition-name: hero_${hash};
          view-transition-class: big_${hash} fade_${hash};
        }
      `);

      const js = api.readFile("/out/entry.js");
      expect(js).toEqualIgnoringWhitespace(`
        // styles.module.css
        var styles_module_default = {
          big: "big_${hash}",
          fade: "fade_${hash}",
          a: "a_${hash}",
          b: "b_${hash}",
          wide: "wide_${hash}",
          tall: "tall_${hash}",
          slow: "slow_${hash}",
          card: "card_${hash}"
        };

        // entry.js
        console.log(styles_module_default);
      `);
    },
  });

  // `::view-transition-group-children()` (css-view-transitions-2) takes the
  // same argument as `::view-transition-group()`. The name and the class get
  // the module hash, the class is exported, and there is no warning.
  // https://github.com/oven-sh/bun/issues/42777
  itBundled("css-module/ViewTransitionGroupChildrenScoped", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(styles);
      `,
      "/styles.module.css": `
        .card {
          view-transition-name: hero;
          view-transition-class: big;
          view-transition-group: contain;
        }
        ::view-transition-group(hero) { animation-duration: 1s }
        ::view-transition-group-children(hero) { overflow: clip }
        ::view-transition-group-children(.big) { overflow: clip }
        ::view-transition-group-children(*):only-child { overflow: visible }
      `,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      const css = api.readFile("/out/entry.css");
      const card = css.match(/\.card_([A-Za-z0-9_-]+)\s*\{/);
      expect(card, ".card should be scoped").not.toBeNull();
      const hash = card![1];

      expect(css).toEqualIgnoringWhitespace(`
        /* styles.module.css */
        .card_${hash} {
          view-transition-name: hero_${hash};
          view-transition-class: big_${hash};
          view-transition-group: contain;
        }

        ::view-transition-group(hero_${hash}) {
          animation-duration: 1s;
        }

        ::view-transition-group-children(hero_${hash}) {
          overflow: clip;
        }

        ::view-transition-group-children(.big_${hash}) {
          overflow: clip;
        }

        ::view-transition-group-children(*):only-child {
          overflow: visible;
        }
      `);

      const js = api.readFile("/out/entry.js");
      expect(js).toEqualIgnoringWhitespace(`
        // styles.module.css
        var styles_module_default = {
          card: "card_${hash}",
          big: "big_${hash}"
        };

        // entry.js
        console.log(styles_module_default);
      `);
    },
  });

  // A module file in a nested directory: the `view-transition-class`
  // declaration, the `::view-transition-*(.class)` selector and the exported
  // value must all carry the same hash.
  itBundled("css-module/ViewTransitionClassNestedDirectory", {
    files: {
      "/entry.js": `
        import styles from './src/deep/styles.module.css';
        console.log(styles);
      `,
      "/src/deep/styles.module.css": `
        .card {
          view-transition-class: slide;
          animation-name: spin;
        }
        @keyframes spin { to { opacity: 0 } }
        ::view-transition-old(.slide) { opacity: 0 }
      `,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      const css = api.readFile("/out/entry.css");
      const card = css.match(/\.card_([A-Za-z0-9_-]+)\s*\{/);
      expect(card, ".card should be scoped").not.toBeNull();
      const hash = card![1];

      expect(css).toEqualIgnoringWhitespace(`
        /* src/deep/styles.module.css */
        .card_${hash} {
          view-transition-class: slide_${hash};
          animation-name: spin_${hash};
        }

        @keyframes spin_${hash} {
          to {
            opacity: 0;
          }
        }

        ::view-transition-old(.slide_${hash}) {
          opacity: 0;
        }
      `);

      const js = api.readFile("/out/entry.js");
      expect(js).toEqualIgnoringWhitespace(`
        // src/deep/styles.module.css
        var styles_module_default = {
          card: "card_${hash}",
          spin: "spin_${hash}",
          slide: "slide_${hash}"
        };

        // entry.js
        console.log(styles_module_default);
      `);
    },
  });

  // Values the grammar rejects stay untouched, so a future keyword or a
  // var() reference is not hashed as if it were a name.
  itBundled("css-module/ViewTransitionUnparsedValuesNotScoped", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(styles.card);
      `,
      "/styles.module.css": `
        .card {
          view-transition-name: var(--name);
          view-transition-class: slide none;
          view-transition-group: 1px;
        }
      `,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      const css = api.readFile("/out/entry.css");
      expect(css).toContain("view-transition-name: var(--name);");
      expect(css).toContain("view-transition-class: slide none;");
      expect(css).toContain("view-transition-group: 1px;");
    },
  });

  itBundled("css-module/ExportsMapMultipleClassesAndComposes", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(styles.alpha, styles.betaGamma);
      `,
      "/styles.module.css": `
        .alpha { color: red; }
        .betaGamma { composes: alpha; color: blue; }
      `,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      const js = api.readFile("/out/entry.js");

      const alpha = js.match(/alpha:\s*"(alpha_[A-Za-z0-9_-]+)"/);
      expect(alpha).not.toBeNull();
      // `composes: alpha` => betaGamma's export contains both hashed names.
      const beta = js.match(/betaGamma:\s*"([^"]+)"/);
      expect(beta).not.toBeNull();
      expect(beta![1]).toContain("betaGamma_");
      expect(beta![1]).toContain(alpha![1]);

      // Printed CSS must use the same hashed names as the exports map.
      const css = api.readFile("/out/entry.css");
      expect(css).toContain(`.${alpha![1]}`);
      const betaOwn = beta![1].split(" ").find(name => name.startsWith("betaGamma_"))!;
      expect(css).toContain(`.${betaOwn}`);
    },
  });

  // `.r` is outside the `.a`/`.b` composes cycle but leads into it, which must not overflow the stack.
  itBundled("css-module/ComposesCycleWithoutTheExportedClass", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(styles);
      `,
      "/styles.module.css": `
        .r { composes: a }
        .a { composes: b; color: red }
        .b { composes: a; margin: 0 }
      `,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      api.expectFile("/out/entry.js").toMatchInlineSnapshot(`
        "// styles.module.css
        var styles_module_default = {
          r: "b_-MSaAA a_-MSaAA r_-MSaAA",
          a: "b_-MSaAA a_-MSaAA",
          b: "a_-MSaAA b_-MSaAA"
        };

        // entry.js
        console.log(styles_module_default);
        "
      `);
    },
  });

  itBundled("css-module/ComposesCycleAcrossFilesWithoutTheExportedClass", {
    files: {
      "/entry.js": `
        import styles from './styles.module.css';
        console.log(styles);
      `,
      "/styles.module.css": `.r { composes: a from "./a.module.css" }`,
      "/a.module.css": `.a { composes: b from "./b.module.css"; color: red }`,
      "/b.module.css": `.b { composes: a from "./a.module.css"; margin: 0 }`,
    },
    entryPoints: ["/entry.js"],
    outdir: "/out",
    onAfterBundle(api) {
      api.expectFile("/out/entry.js").toMatchInlineSnapshot(`
        "// styles.module.css
        var styles_module_default = {
          r: "b_Kd7Gww a_BLNoTg r_-MSaAA"
        };

        // entry.js
        console.log(styles_module_default);
        "
      `);
    },
  });
});

// `bun build --no-bundle` prints a module file with no link step. Class
// symbols have no final name there, so the printer hashes the original name
// like it does for keyframes.
test("css-module/NoBundleHashesClassSymbols", async () => {
  using dir = tempDir("css-module-no-bundle", {
    "styles.module.css": `
      .card { view-transition-class: slide; animation-name: spin }
      @keyframes spin { to { opacity: 0 } }
      ::view-transition-old(.slide) { opacity: 0 }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "--no-bundle", "styles.module.css"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const card = stdout.match(/\.card_([A-Za-z0-9_-]+)\s*\{/);
  expect(card, ".card should be scoped").not.toBeNull();
  const hash = card![1];
  expect(stdout).toEqualIgnoringWhitespace(`
    .card_${hash} {
      view-transition-class: slide_${hash};
      animation-name: spin_${hash};
    }

    @keyframes spin_${hash} {
      to {
        opacity: 0;
      }
    }

    ::view-transition-old(.slide_${hash}) {
      opacity: 0;
    }
  `);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

// The hash comes from the path relative to the project root, as in a bundled
// build, so two module files with the same basename get different names.
test("css-module/NoBundleHashesByRelativePath", async () => {
  using dir = tempDir("css-module-no-bundle-nested", {
    "a/styles.module.css": `.card { color: red }`,
    "b/styles.module.css": `.card { color: blue }`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "--no-bundle", "a/styles.module.css", "b/styles.module.css", "--outdir", "out"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  const a = await Bun.file(`${dir}/out/a/styles.module.css`).text();
  const b = await Bun.file(`${dir}/out/b/styles.module.css`).text();
  const hashA = a.match(/\.card_([A-Za-z0-9_-]+)\s*\{/)?.[1];
  const hashB = b.match(/\.card_([A-Za-z0-9_-]+)\s*\{/)?.[1];
  expect(hashA).toBeDefined();
  expect(hashB).toBeDefined();
  expect(hashA).not.toBe(hashB);
});

test("a resolve error in CSS covers the whole url() and composes path", async () => {
  using dir = tempDir("css-resolve-error-range", {
    "a.module.css": [
      "@font-face { src: url('/fonts/missing.woff2') format('woff2'); }",
      '.a { background: url("./missing.png"); }',
      ".b { composes: x from   './missing.css'; }",
    ].join("\n"),
  });
  const result = await Bun.build({ entrypoints: [join(String(dir), "a.module.css")], throw: false });

  // `column` is 1-based.
  const ranges = result.logs.map(({ position }) =>
    position!.lineText.slice(position!.column - 1, position!.column - 1 + position!.length),
  );
  expect(ranges).toEqual([`url('/fonts/missing.woff2')`, `url("./missing.png")`, `'./missing.css'`]);
});

describe("bare :global", () => {
  // react-datepicker ships such a file.
  itBundled("css-module/BareGlobalPseudoClassInPlainCss", {
    files: {
      "/index.css": /* css */ `
      :global .react-datepicker__x::before {
        color: red;
      }
      .z {
        color: blue;
      }
      `,
    },
    outdir: "/out",
    entryPoints: ["/index.css"],
    onAfterBundle(api) {
      api.expectFile("/out/index.css").toEqualIgnoringWhitespace(`
      /* index.css */
      :global .react-datepicker__x:before {
        color: red;
      }
      .z {
        color: #00f;
      }
      `);
    },
  });
});

describe("css modules", () => {
  /**
   * Bundles the first of `files` through a JS import. `css` is the stylesheet on one line, without
   * comments and with every `_<hash>` written `_H`. `styles` is the default export of the file.
   */
  async function bundle(files: Record<string, string>) {
    using dir = tempDir("css-modules", {
      ...files,
      "entry.js": `export { default } from "./${Object.keys(files)[0]}";`,
    });
    const out = join(String(dir), "out");
    const result = await Bun.build({ entrypoints: [join(String(dir), "entry.js")], outdir: out, throw: false });
    const logs = result.logs.map(log => Bun.stripANSI(log.message));
    if (!result.success) return { logs };
    const unhash = (text: string) => text.replace(/_[\w-]{6}(?![\w-])/g, "_H");
    const css = await Bun.file(join(out, "entry.css")).text();
    const { default: styles } = await import(join(out, "entry.js"));
    return {
      logs,
      css: unhash(css.replace(/\/\*.*?\*\//g, ""))
        .replace(/\s+/g, " ")
        .trim(),
      styles: JSON.parse(unhash(JSON.stringify(styles))) as Record<string, string>,
    };
  }

  const keyframes = "@keyframes spin { to { opacity: 0 } }";
  const keyframesOut = "@keyframes spin_H { to { opacity: 0; } }";

  test.concurrent.each([
    {
      name: "a @counter-style name stays global, as the list-style that names it does",
      css: `@counter-style thumbs { system: cyclic; symbols: "x" } .a { list-style: thumbs }`,
      out: `@counter-style thumbs { system: cyclic; symbols: "x"; } .a_H { list-style: thumbs; }`,
      styles: { a: "a_H" },
    },
    {
      name: "a @keyframes name is exported",
      css: `${keyframes} .a { animation: spin 1s }`,
      out: `${keyframesOut} .a_H { animation: 1s spin_H; }`,
      styles: { spin: "spin_H", a: "a_H" },
    },
    {
      name: "a class named like an earlier @keyframes can still be composed",
      css: `${keyframes} .spin { animation: spin 1s } .b { composes: spin; color: red }`,
      out: `${keyframesOut} .spin_H { animation: 1s spin_H; } .b_H { color: red; }`,
      styles: { spin: "spin_H", b: "spin_H b_H" },
    },
    {
      name: "animation after a nested rule names the hashed @keyframes",
      css: `${keyframes} .a { &.b { color: red } animation: spin 1s }`,
      out: `${keyframesOut} .a_H.b_H { color: red; } .a_H { animation: 1s spin_H; }`,
      styles: { spin: "spin_H", a: "a_H", b: "b_H" },
    },
    {
      name: "animation with var() names the hashed @keyframes",
      css: `${keyframes}
        .a { animation: spin var(--d) linear }
        .b { animation-name: var(--x), spin }
        .c { animation: var(--d) ease-in-out infinite alternate both paused spin }
        .d { animation: inherit }`,
      out: `${keyframesOut} .a_H { animation: spin_H var(--d) linear; } .b_H { animation-name: var(--x), spin_H; } .c_H { animation: var(--d) ease-in-out infinite alternate both paused spin_H; } .d_H { animation: inherit; }`,
      styles: { spin: "spin_H", a: "a_H", b: "b_H", c: "c_H", d: "d_H" },
    },
    {
      name: "names inside :global() are not exported",
      css: `.root :global(.ant-btn) { color: red } :global(#app) .x { color: blue }`,
      out: `.root_H .ant-btn { color: red; } #app .x_H { color: #00f; }`,
      styles: { root: "root_H", x: "x_H" },
    },
    {
      name: ":global() ends at its closing parenthesis",
      css: `:global(.g) .a { color: red } .g { color: blue }`,
      out: `.g .a_H { color: red; } .g_H { color: #00f; }`,
      styles: { a: "a_H", g: "g_H" },
    },
    {
      name: "a bare :global inside :host() ends at its closing parenthesis",
      css: `:host(:global .dark) .title { color: red }`,
      out: `:host(.dark) .title_H { color: red; }`,
      styles: { title: "title_H" },
    },
    {
      name: "the at-rules of Tailwind and Mantine stay in their class, so every exported class has a rule",
      css: `.wrapper { @apply flex; & cite { @apply text-base; } } .hidden { @mixin larger-than $x { display: none } }`,
      out: `.wrapper_H { @apply flex; } .wrapper_H cite { @apply text-base; } .hidden_H { @mixin larger-than $x { display: none } }`,
      styles: { wrapper: "wrapper_H", hidden: "hidden_H" },
    },
    {
      name: ":local() inside :global()",
      css: `:global(.g :local(.l)) .m { color: red }`,
      out: `.g .l_H .m_H { color: red; }`,
      styles: { l: "l_H", m: "m_H" },
    },
    {
      name: "a bare :global or :local holds up to the next one or the comma",
      css: `.c1 :local .c2 :global .c3 .c4 :local .c5, .c3 { color: red } :global .g > .h { color: blue }`,
      out: `.c1_H .c2_H .c3 .c4 .c5_H, .c3_H { color: red; } .g > .h { color: #00f; }`,
      styles: { c1: "c1_H", c2: "c2_H", c5: "c5_H", c3: "c3_H" },
    },
    {
      name: "a bare :global ends with the selector list that holds it, and with the prelude",
      css: `.a:not(:global .g) .b { color: red } :global .g { .n { color: blue } }`,
      out: `.a_H:not(.g) .b_H { color: red; } .g .n_H { color: #00f; }`,
      styles: { a: "a_H", b: "b_H", n: "n_H" },
    },
    {
      name: "a bare :global or :local needs no space around it",
      css: `:global.g, .a:global.h:local.b, .a:global .i, :local.c, .a :global > .j { color: red }`,
      out: `.g, .a_H.h.b_H, .a_H .i, .c_H, .a_H > .j { color: red; }`,
      styles: { a: "a_H", b: "b_H", c: "c_H" },
    },
    {
      name: "a :global block is a part of the block around it",
      css: `.a { top: 0; :global { left: 0; .g { top: 1px } :local { .b { top: 2px } } } .c { top: 3px } }
        :global { .h { top: 4px } @keyframes spin { to { top: 0 } } } .d { top: 5px }`,
      out: `.a_H { top: 0; left: 0; } .a_H .g { top: 1px; } .a_H .b_H { top: 2px; } .a_H .c_H { top: 3px; } .h { top: 4px; } @keyframes spin { to { top: 0; } } .d_H { top: 5px; }`,
      styles: { a: "a_H", b: "b_H", c: "c_H", d: "d_H" },
    },
    {
      name: "a bare :global at the end of the selector makes the block global",
      css: `.a :global { .g { top: 0 } } .b { :global > .h { top: 1px } }`,
      out: `.a_H .g { top: 0; } .b_H > .h { top: 1px; }`,
      styles: { a: "a_H", b: "b_H" },
    },
    {
      name: "names in the values of a :global block",
      css: `.a { :global { animation: 1s spin; view-transition-name: hero; composes: g } } .b { animation: 1s spin }
        :global { ::view-transition-old(hero) { top: 0 } }`,
      out: `.a_H { animation: 1s spin; view-transition-name: hero; } .b_H { animation: 1s spin_H; } ::view-transition-old(hero) { top: 0; }`,
      styles: { a: "g a_H", b: "b_H" },
    },
    {
      name: "view transition names and classes inside :global()",
      css: `:global(::view-transition-old(root)) { opacity: 0 }
        :global(::view-transition-group(*.card)) { top: 0 }
        ::view-transition-new(hero) { opacity: 1 }`,
      out: `::view-transition-old(root) { opacity: 0; } ::view-transition-group(*.card) { top: 0; } ::view-transition-new(hero_H) { opacity: 1; }`,
      styles: {},
    },
    {
      name: "a view transition name after a bare :global matches its declaration",
      css: `:global .g { view-transition-name: hero } :global .h::view-transition-old(hero) { top: 0 } :global ::view-transition-new(root) { top: 1px }`,
      out: `.g { view-transition-name: hero_H; } .h::view-transition-old(hero_H) { top: 0; } ::view-transition-new(root) { top: 1px; }`,
      styles: {},
    },
    {
      name: "the name in env() is global",
      css: `.a { top: env(titlebar-area-height) }`,
      out: `.a_H { top: env(titlebar-area-height); }`,
      styles: { a: "a_H" },
    },
    {
      name: "a container name is global in the declaration and in the query",
      css: `.box { container: page / inline-size } @container page (width > 1px) { .x { color: red } }`,
      out: `.box_H { container: page / inline-size; } @container page (width > 1px) { .x_H { color: red; } }`,
      styles: { box: "box_H", x: "x_H" },
    },
    {
      name: "a repeated rule is printed once",
      css: `.a { color: red } .b { margin: 0 } .a { color: red }`,
      out: `.b_H { margin: 0; } .a_H { color: red; }`,
      styles: { a: "a_H", b: "b_H" },
    },
  ])("$name", async ({ css, out, styles, logs = [] }) => {
    expect(await bundle({ "styles.module.css": css })).toEqual({ logs, css: out, styles });
  });

  const nested = '"composes" is not allowed inside nested selectors';
  const notSingleClass = '"composes" only works inside single class selectors';

  test.concurrent.each([
    {
      name: "after a nested rule",
      css: `.c { color: red } .a { &:hover { color: green } composes: c; color: blue }`,
      styles: { c: "c_H", a: "c_H a_H" },
      logs: [],
    },
    {
      name: "in a nested rule, then in the rule that holds it",
      css: `.c { color: red } .a { .z { composes: c; color: blue } composes: c }`,
      logs: [nested],
    },
    {
      name: "in a rule inside @media and @layer",
      css: `.c { color: red } @media print { @layer x { .b { composes: c; color: blue } } }`,
      styles: { c: "c_H", b: "c_H b_H" },
      logs: [],
    },
    {
      name: "in @media inside a rule",
      css: `.c { color: red } .a { @media print { composes: c; color: blue } }`,
      logs: [nested],
    },
    {
      name: "under a list of single classes",
      css: `.c { color: red } .a, :local(.b) { composes: c; color: blue }`,
      styles: { c: "c_H", a: "c_H a_H", b: "c_H b_H" },
      logs: [],
    },
    {
      name: "under a list with another selector in it",
      css: `.c { color: red } .a, .b:hover { composes: c; color: blue }`,
      logs: [notSingleClass],
    },
    {
      name: "under a selector that is not one class",
      css: `.c { color: red } .a .b { composes: c; color: blue }`,
      logs: [notSingleClass],
    },
    {
      name: "refused, from a file that does not exist",
      css: `.a .b { composes: x from "./missing.module.css"; color: blue }`,
      logs: [notSingleClass],
    },
  ])("composes $name", async ({ css, styles, logs }) => {
    const result = await bundle({ "styles.module.css": css });
    if (!styles) return expect(result).toEqual({ logs });
    expect({ styles: result.styles, logs: result.logs }).toEqual({ styles, logs });
    expect(result.css).toContain("color: #00f;");
    expect(result.css).not.toContain("composes");
  });

  test.concurrent("composes in a module imported with layer()", async () => {
    expect(
      await bundle({
        "wrap.css": `@import "./styles.module.css" layer(base);`,
        "styles.module.css": `.c { color: red } .b { composes: c; color: blue }`,
      }),
    ).toEqual({ logs: [], css: `@layer base { .c_H { color: red; } .b_H { color: #00f; } }`, styles: {} });
  });

  test.concurrent("composes of a name that only :global() holds is an error", async () => {
    expect(await bundle({ "styles.module.css": `:global(.g) { color: red } .a { composes: g }` })).toEqual({
      logs: [expect.stringContaining('The name "g" never appears in')],
    });
  });

  test.concurrent("the composes conflict check sees the custom properties of every rule of a class", async () => {
    const { logs } = await bundle({
      "styles.module.css": `.button { --x: 2; composes: other from "./other.module.css" } .button { --y: 3 }`,
      "other.module.css": `.other { --x: 1; --y: 1 }`,
    });
    expect(logs.toSorted()).toEqual([
      expect.stringContaining("The value of --x in the class button is undefined."),
      expect.stringContaining("The value of --y in the class button is undefined."),
    ]);
  });

  test.concurrent("composes in a plain stylesheet is an unknown property, not an import", async () => {
    expect(
      await bundle({
        "plain.css": `.k { composes: g from "./g.css" } .j { composes: m from "./missing.css" } .i { composes: 12px }`,
        "g.css": `.g { color: green }`,
      }),
    ).toEqual({
      logs: [],
      css: `.k { composes: g from "./g.css"; } .j { composes: m from "./missing.css"; } .i { composes: 12px; }`,
      styles: {},
    });
  });

  test.concurrent("composes conflicts name the unprefixed property and come in a fixed order", async () => {
    const { logs } = await bundle({
      "styles.module.css": `.a { composes: b from "./other.module.css"; view-transition-group: x; -webkit-transform: none; margin-top: var(--m); background-color: red }`,
      "other.module.css": `.b { margin-top: 0; view-transition-group: y; background-color: blue; transform: none }`,
    });
    expect(logs).toEqual(
      ["background-color", "margin-top", "transform", "view-transition-group"].map(
        name => `The value of ${name} in the class a is undefined.`,
      ),
    );
  });

  test.concurrent.each([
    ["12px", "Invalid declaration"],
    ["a, b", "Unexpected token: ,"],
  ])("composes: %s in a module is an error, not an unparsed value", async (value, error) => {
    expect(await bundle({ "styles.module.css": `.a { top: 0 } .b { top: 1px } .c { composes: ${value} }` })).toEqual({
      logs: [error],
    });
  });
});

describe("bare :global and :local: what stays an error", () => {
  describe.each([
    ["NothingAfter", ".a > :global ", "Found a dangling combinator with no selector"],
    ["FunctionAfterPart", ".a::part(x):global(.g)", "Token is not allowed in this state"],
  ])("%s", (name, selector, error) => {
    itBundled(`css-module/BareGlobal${name}IsAnError`, {
      files: {
        "/index.module.css": `${selector}{ color: red; }`,
      },
      outdir: "/out",
      entryPoints: ["/index.module.css"],
      bundleErrors: {
        "/index.module.css": [error],
      },
    });
  });
});
