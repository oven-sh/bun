const { finish, same, together } = require("../lib.mjs");
const { SourceMapGenerator, SourceMapConsumer } = require("source-map-js");

function work(id) {
  together();
  for (let i = 0; i < 200; i++) {
    const generator = new SourceMapGenerator({ file: "out.js", sourceRoot: "src" });
    for (let line = 1; line <= 50; line++)
      generator.addMapping({ source: `t${id}/f${line % 3}.js`, generated: { line, column: id }, original: { line: line + i, column: 0 } });
    const consumer = new SourceMapConsumer(generator.toJSON());
    for (let line = 1; line <= 50; line++) {
      const at = consumer.originalPositionFor({ line, column: id });
      same("position", `${at.source}:${at.line}`, `src/t${id}/f${line % 3}.js:${line + i}`);
    }
  }
}

finish(id => new Thread(work, id));
