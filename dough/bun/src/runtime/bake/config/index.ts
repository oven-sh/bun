"use on demand";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { letters } from "dough";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { zBoxFromVec } from "../../../bun-core/util.ts";
import { systemErrnoErrNameName } from "../../../errno/index.ts";
import { jsGlobalObjectThrowError, jsGlobalObjectThrowInvalidArguments } from "../../../jsc/jsglobal-object.ts";
import {
  jsValueGet2,
  jsValueGetOptional,
  jsValueGetOptionalSlice_Str,
  jsValueIsObject,
  jsValueIsString,
  jsValueToBunString,
} from "../../../jsc/jsvalue.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { BuildConfigSubset, SplitBundlerOptions } from "./bundler.ts";
import { Framework, resolveDirOption } from "./framework.ts";
import { dropSplitBundlerOptions } from "../../members.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { getcwdAlloc } from "../../../sys/index.ts";

/** export default { app: ... }; */
const API_NAME: string = "app";

/** Rust version of the TS definition 'Bake.Options' in 'bake.d.ts' */
export class UserOptions implements Value {
  constructor(
    readonly bundlerOptions: Inline<Pinned<SplitBundlerOptions>>,
    readonly root: Bytes,
    readonly framework: Inline<Pinned<Framework>>,
  ) {}

  static fromJs(config: JSValue): Pinned<UserOptions> {
    const bundlerOptions = SplitBundlerOptions.default();
    let bundlerOptionsLives = true;
    try {
      if (!jsValueIsObject(config)) {
        // Allow users to do `export default { app: 'react' }` for convenience
        if (jsValueIsString(config)) {
          const bunstr = jsValueToBunString(config);
          const utf8String = bunstr.toUtf8();
          if (isSame(utf8BytesSlice(utf8String), letters("react"))) {
            const z = caught(() => getcwdAlloc(), ThrownSysErrorError);
            if (z instanceof ThrownSysErrorError) {
              throw new ThrownJsError(
                jsGlobalObjectThrowError(z.error.toZigErr(), "Failed to get the current working directory", systemErrnoErrNameName),
              );
            }
            const react = Framework.react();
            bundlerOptionsLives = false;
            return new UserOptions(bundlerOptions.moved(), z, react.moved());
          }
        }
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`'${API_NAME}' is not an object`));
      }
      const jsOptions = jsValueGetOptional(config, "bundlerOptions");
      if (jsOptions !== null) {
        const serverOptions = jsValueGetOptional(jsOptions, "server");
        if (serverOptions !== null) bundlerOptions.server.become(BuildConfigSubset.fromJs(serverOptions));
        const clientOptions = jsValueGetOptional(jsOptions, "client");
        if (clientOptions !== null) bundlerOptions.client.become(BuildConfigSubset.fromJs(clientOptions));
        const ssrOptions = jsValueGetOptional(jsOptions, "ssr");
        if (ssrOptions !== null) bundlerOptions.ssr.become(BuildConfigSubset.fromJs(ssrOptions));
      }
      const v = jsValueGet2(config, "framework");
      if (v === null) {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`'${API_NAME}' is missing 'framework'`));
      }
      const framework = Framework.fromJs(v, bundlerOptions);
      const slice = jsValueGetOptionalSlice_Str(config, "root");
      let root: Bytes;
      if (slice !== null) {
        // Make the root absolute because the dev server strips it off absolute file paths.
        const root2 = resolveDirOption(utf8BytesSlice(slice));
        if (root2 !== null) {
          root = zBoxFromVec(root2);
        } else {
          throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`'${API_NAME}.root' is too long`));
        }
      } else {
        const z = caught(() => getcwdAlloc(), ThrownSysErrorError);
        if (!(z instanceof ThrownSysErrorError)) {
          root = z;
        } else {
          throw new ThrownJsError(
            jsGlobalObjectThrowError(z.error.toZigErr(), "Failed to get the current working directory", systemErrnoErrNameName),
          );
        }
      }
      const pluginArray = jsValueGet2(config, "plugins");
      if (pluginArray !== null) bundlerOptions.parsePluginArray(pluginArray);
      bundlerOptionsLives = false;
      return new UserOptions(bundlerOptions.moved(), root, framework.moved());
    } finally {
      if (bundlerOptionsLives) dropSplitBundlerOptions(bundlerOptions);
    }
  }
}
