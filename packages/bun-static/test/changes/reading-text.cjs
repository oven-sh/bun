require("./readers.cjs")(code => (0, eval)(`/* bun:jsc */ ${code}`));
