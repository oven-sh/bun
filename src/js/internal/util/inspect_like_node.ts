// What util.inspect() shows of native classes whose members are accessors. Bun's own console knows them by type.
const { formatWithOptions, inspect } = require("internal/util/inspect");

const membersByTag = {
  __proto__: null,
  Response: ["status", "statusText", "headers", "body", "bodyUsed", "ok", "redirected", "type", "url"],
  // prettier-ignore
  Request: [
    "method", "url", "headers", "destination", "referrer", "referrerPolicy", "mode", "credentials", "cache", "redirect",
    "integrity", "keepalive", "isReloadNavigation", "isHistoryNavigation", "signal",
  ],
};

function formDataToObject(formData: Iterable<[string, unknown]>) {
  const shown: any = { __proto__: null };
  for (const [name, value] of formData) {
    if (!shown[name]) shown[name] = value;
    else if ($isArray(shown[name])) shown[name].push(value);
    else shown[name] = [shown[name], value];
  }
  return shown;
}

function asError(value: any, tag: string) {
  const { message, position } = value;
  const error: any = new Error(message);
  if (tag === "BuildMessage") {
    error.name = tag;
    error.stack = `${tag}: ${message}`;
    if (position) error.stack += `\n    at ${position.file}:${position.line}:${position.column}`;
  } else {
    error.stack = value.stack;
    error.code = value.code;
    const { requireStack } = value;
    if (requireStack !== undefined) error.requireStack = requireStack;
  }
  return Object.assign(error, value);
}

// https://github.com/nodejs/node/tree/v26.12.1/deps/undici/src/lib/web/fetch
function inspectLikeNode(value: any, tag: string, options: any): string | undefined {
  try {
    if (tag === "ResolveMessage" || tag === "BuildMessage") return inspect(asError(value, tag), options);
    if (tag === "FormData") {
      const text = formatWithOptions(options, formDataToObject(value));
      return `FormData ${text.slice(text.indexOf("]") + 2)}`;
    }
    const shown = {};
    for (const name of membersByTag[tag]) if (name in value) shown[name] = value[name];
    return `${tag} ${formatWithOptions({ ...options, depth: options.depth ?? 2 }, shown)}`;
  } catch {
    // The prototype itself, or an object that only has the tag.
  }
}

export default inspectLikeNode;
