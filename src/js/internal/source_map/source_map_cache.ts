// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/source_map/source_map_cache.js
const { isAbsolute, resolve } = require("node:path");
const { fileURLToPath, pathToFileURL } = Bun;
const { SourceMap, getSourceMapsSupport } = require("node:module");

const ownSourceMap = $bindgen("sourcemap.bind.ts", "ownSourceMap") as (
  path: string,
  knownId: number,
) => [id: number, url: string, lineLengths: number[]] | true | undefined;

const readSourceMap = $bindgen("sourcemap.bind.ts", "readSourceMap") as (
  moduleURL: string,
  url: string,
) => [json: string, baseURL: string] | undefined;

const kLeadingProtocol = new RegExp("^\\w+://");
const kUnderNodeModules = new RegExp("[/\\\\]node_modules[/\\\\](.+?)(?=[/\\\\])");

const sourceMaps = new Map<string, { id: number; sourceMap: object | undefined }>();

function dataFromUrl(sourceURL: string, sourceMappingURL: string) {
  try {
    const { 0: json, 1: baseURL } = readSourceMap(sourceURL, sourceMappingURL)!;
    const data = JSON.parse(json);
    data.sources = data.sources.map(source => {
      source = (data.sourceRoot || "") + source;
      return isAbsolute(source) ? pathToFileURL(source).href : new URL(source, baseURL).href;
    });
    data.sourceRoot = "";
    return data;
  } catch {
    return null;
  }
}

function findSourceMap(sourceURL) {
  if (typeof sourceURL !== "string" || sourceURL.startsWith("node:")) return undefined;
  if (!getSourceMapsSupport().nodeModules && kUnderNodeModules.test(sourceURL)) return undefined;

  try {
    const path = kLeadingProtocol.test(sourceURL) ? fileURLToPath(sourceURL) : resolve(sourceURL);
    const known = sourceMaps.$get(path);
    const own = ownSourceMap(path, known?.id ?? -1);
    if (own === true) return known!.sourceMap;
    if (own === undefined) {
      sourceMaps.$delete(path);
      return undefined;
    }
    const { 0: id, 1: url, 2: lineLengths } = own;
    const data = dataFromUrl(pathToFileURL(path).href, url);
    const sourceMap = data === null ? undefined : new SourceMap(data, { lineLengths });
    sourceMaps.$set(path, { id, sourceMap });
    return sourceMap;
  } catch {
    return undefined;
  }
}

// getErrorSource() of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/source_map/prepare_stack_trace.js
function getErrorSource(sourceURL: string, original: string, originalLine: number, originalColumn: number) {
  let line: string | undefined;
  try {
    const { sources, sourcesContent } = (findSourceMap(sourceURL) as any).payload;
    const isFile = isAbsolute(original);
    const fs = require("internal/fs/binding");
    const source =
      sourcesContent?.[sources.indexOf(isFile ? pathToFileURL(original).href : original)] ||
      (isFile && fs.statSync(original).isFile() ? fs.readFileSync(original, "utf8") : undefined);
    line = source.split(new RegExp("\\r?\\n"), originalLine + 1)[originalLine];
  } catch {}
  if (!line) return undefined;
  const { getStringWidth } = require("internal/util/inspect");
  let prefix = "";
  for (const character of line.slice(0, originalColumn + 1)) {
    prefix += character === "\t" ? "\t" : " ".repeat(getStringWidth(character));
  }
  return `${original}:${originalLine + 1}\n${line}\n${prefix.slice(0, -1)}^\n`;
}

const kSourceMappingURL = new RegExp("/[*/][#@]\\s+sourceMappingURL=(\\S+)", "g");
const kLineTerminator = new RegExp("[\\n\\u2028\\u2029]");

/** An entry of "source-map-cache" in a file of NODE_V8_COVERAGE. */
function sourceMapForCoverage(sourceURL: string, content: string) {
  if (!sourceURL.startsWith("file:")) return undefined;
  if (!getSourceMapsSupport().nodeModules && kUnderNodeModules.test(sourceURL)) return undefined;
  let url: string | undefined;
  for (let match; (match = kSourceMappingURL.exec(content));) url = match[1];
  if (url === undefined) return undefined;
  const data = dataFromUrl(sourceURL, url);
  return { lineLengths: content.split(kLineTerminator).map(line => line.length), data, url: data ? null : url };
}

export default { findSourceMap, getErrorSource, getSourceMapsSupport, sourceMapForCoverage };
