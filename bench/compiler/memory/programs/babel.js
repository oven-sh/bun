import babel from "@babel/core";
import env from "@babel/preset-env";
import { digest, filesOf, printDigest, read } from "./inputs.js";

const options = { presets: [env], configFile: false, babelrc: false, browserslistConfigFile: false, sourceMaps: true };
for (const file of filesOf("three/src", /\.js$/).slice(0, 300)) digest(babel.transformSync(read(file), options).code);
printDigest();
