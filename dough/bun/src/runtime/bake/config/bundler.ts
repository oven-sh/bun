"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { sourceMapModeFromJs } from "../../../bundler-jsc/source-map-mode-jsc.ts";
import { DotEnvBehavior } from "../../../dotenv/env-loader.ts";
import { jsGlobalObjectThrowInvalidArguments } from "../../../jsc/jsglobal-object.ts";
import {
  jsValueArrayIterator,
  jsValueCreateEmptyObject,
  jsValueGetBooleanLoose,
  jsValueGetFunction,
  jsValueGetOptional,
  jsValueGetOptionalSlice_Str,
  jsValueIsObject,
} from "../../../jsc/jsvalue.ts";
import { Optional } from "../../../jsc/strong.ts";
import { JSVALUE_NULL, type JSValue } from "../../../model/jsc/js-value.ts";
import { SourceMapMode, StringMap } from "../../../options-types/schema.ts";
import { BunPluginTarget, OwnedPlugin, pluginAddPlugin } from "../../api/jsbundler.ts";
import { dropSplitBundlerOptions } from "../../members.ts";
import { throwErrInvalidArgType } from "../../node/util/validators.ts";

/** `bake.SplitBundlerOptions` — per-graph bundler config + shared plugin. */
export class SplitBundlerOptions implements Value {
  constructor(
    public plugin: Pinned<OwnedPlugin> | null,
    /** The promise of the `setup()` calls that have not finished. Nothing is bundled until it settles. */
    readonly pluginSetup: Inline<Pinned<Optional>>,
    readonly client: Inline<Pinned<BuildConfigSubset>>,
    readonly server: Inline<Pinned<BuildConfigSubset>>,
    readonly ssr: Inline<Pinned<BuildConfigSubset>>,
  ) {}

  moved(): SplitBundlerOptions {
    return new SplitBundlerOptions(this.plugin, this.pluginSetup.moved(), this.client.moved(), this.server.moved(), this.ssr.moved());
  }

  become(this: Pinned<SplitBundlerOptions>, other: SplitBundlerOptions): void {
    this.plugin = other.plugin;
    this.pluginSetup.become(other.pluginSetup);
    this.client.become(other.client);
    this.server.become(other.server);
    this.ssr.become(other.ssr);
  }

  [Symbol.dispose](this: Pinned<SplitBundlerOptions>): void {
    "use inline";
    dropSplitBundlerOptions(this);
  }

  static default(): Pinned<SplitBundlerOptions> {
    "use inline";
    return new SplitBundlerOptions(
      /* plugin */ null,
      /* pluginSetup */ Optional.default2().moved(),
      /* client */ BuildConfigSubset.default().moved(),
      /* server */ BuildConfigSubset.default().moved(),
      /* ssr */ BuildConfigSubset.default().moved(),
    );
  }

  parsePluginArray(this: Pinned<SplitBundlerOptions>, pluginArray: JSValue): void {
    // Create the Plugin and assign it to `opts.plugin` BEFORE iterating,
    // so `plugins: []` still leaves `self.plugin = Some(_)`.
    if (this.plugin === null) this.plugin = OwnedPlugin.new(BunPluginTarget.Bun);
    const plugin = this.plugin;
    const emptyObject = jsValueCreateEmptyObject(0);
    const iter = jsValueArrayIterator(pluginArray);
    for (let pluginConfig = iter.next(); pluginConfig !== null; pluginConfig = iter.next()) {
      if (!jsValueIsObject(pluginConfig)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected plugin to be an object"));
      const slice = jsValueGetOptionalSlice_Str(pluginConfig, "name");
      if (slice !== null) {
        if (utf8BytesSlice(slice).length === 0) {
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected plugin to have a non-empty name"));
        }
      } else {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected plugin to have a name"));
      }
      const f = jsValueGetFunction(pluginConfig, "setup");
      if (f === null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected plugin to have a setup() function"));
      const previous = this.pluginSetup.get() ?? JSVALUE_NULL;
      const setup = pluginAddPlugin(plugin.value, f, emptyObject, previous, false, true);
      if (setup.asPromise() !== null) this.pluginSetup.set(setup);
    }
  }
}

export class BuildConfigSubset implements Value {
  constructor(
    public env: DotEnvBehavior,
    public envPrefix: Bytes | null,
    readonly define: Inline<Pinned<StringMap>>,
    public sourceMap: SourceMapMode,
    public minifySyntax: boolean | null,
    public minifyIdentifiers: boolean | null,
    public minifyWhitespace: boolean | null,
  ) {}

  moved(): BuildConfigSubset {
    return new BuildConfigSubset(
      this.env,
      this.envPrefix,
      this.define.moved(),
      this.sourceMap,
      this.minifySyntax,
      this.minifyIdentifiers,
      this.minifyWhitespace,
    );
  }

  become(this: Pinned<BuildConfigSubset>, other: BuildConfigSubset): void {
    this.env = other.env;
    this.envPrefix = other.envPrefix;
    this.define.become(other.define);
    this.sourceMap = other.sourceMap;
    this.minifySyntax = other.minifySyntax;
    this.minifyIdentifiers = other.minifyIdentifiers;
    this.minifyWhitespace = other.minifyWhitespace;
  }

  static default(): Pinned<BuildConfigSubset> {
    "use inline";
    return new BuildConfigSubset(
      DotEnvBehavior._none,
      /* envPrefix */ null,
      /* define */ StringMap.EMPTY().moved(),
      SourceMapMode.External,
      /* minifySyntax */ null,
      /* minifyIdentifiers */ null,
      /* minifyWhitespace */ null,
    );
  }

  static fromJs(jsOptions: JSValue): Pinned<BuildConfigSubset> {
    const options = BuildConfigSubset.default();
    const val = jsValueGetOptional(jsOptions, "sourcemap");
    if (val !== null) {
      const sourcemap = sourceMapModeFromJs(val);
      if (sourcemap !== null) options.sourceMap = sourcemap;
      else throw new ThrownJsError(throwErrInvalidArgType("sourcemap", '"inline" | "external" | "linked"', val));
    }
    const minifyOptions = jsValueGetOptional(jsOptions, "minify");
    if (minifyOptions !== null) {
      if (minifyOptions.isBoolean() && minifyOptions.asBoolean()) {
        options.minifySyntax = minifyOptions.asBoolean();
        options.minifyIdentifiers = minifyOptions.asBoolean();
        options.minifyWhitespace = minifyOptions.asBoolean();
      } else {
        const value = jsValueGetBooleanLoose(minifyOptions, "whitespace");
        if (value !== null) options.minifyWhitespace = value as boolean | null;
        const booleanLoose = jsValueGetBooleanLoose(minifyOptions, "syntax");
        if (booleanLoose !== null) options.minifySyntax = booleanLoose as boolean | null;
        const value2 = jsValueGetBooleanLoose(minifyOptions, "identifiers");
        if (value2 !== null) options.minifyIdentifiers = value2 as boolean | null;
      }
    }
    return options;
  }
}
