// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/process/permission.js
const enabled: boolean = $bindgen("permission.bind.ts", "isEnabled")();
const audit: boolean = $bindgen("permission.bind.ts", "isAudit")();
const nativeHas = $bindgen("permission.bind.ts", "has");
const nativeDrop = $bindgen("permission.bind.ts", "drop");
const accessError: (scope: string, resource: string) => Error | undefined = $bindgen(
  "permission.bind.ts",
  "accessError",
);

function normalizeReference(scope: string, reference: unknown): string | Uint8Array | undefined {
  if (reference == null) return undefined;
  if (require("internal/url").isURL(reference)) {
    return scope.startsWith("fs") ? Bun.fileURLToPath(reference as URL) : (reference as URL).href;
  }
  if (require("node:util/types").isUint8Array(reference)) return reference as Uint8Array;
  require("internal/validators").validateString(reference, "reference");
  return reference as string;
}

function has(scope: string, reference?: unknown): boolean {
  require("internal/validators").validateString(scope, "scope");
  const normalized = normalizeReference(scope, reference);
  return normalized?.length !== 0 && nativeHas(scope, normalized ?? "");
}

function drop(scope: string, reference?: unknown) {
  require("internal/validators").validateString(scope, "scope");
  nativeDrop(scope, normalizeReference(scope, reference) ?? "");
}

/** `THROW_IF_INSUFFICIENT_PERMISSIONS` */
function check(scope: string, resource: string = "") {
  if (!enabled) return;
  const error = accessError(scope, resource);
  if (error !== undefined) throw error;
}

function publish(name: string, permission: string, resource: string, isDrop: boolean) {
  const channel = require("node:diagnostics_channel").channel(`node:permission-model:${name}`);
  if (!channel.hasSubscribers) return;
  channel.publish({ permission, resource, drop: isDrop || undefined });
}

function availableFlags() {
  return [
    "--allow-fs-read",
    "--allow-fs-write",
    "--allow-fs-vfs",
    "--allow-addons",
    "--allow-child-process",
    "--allow-net",
    "--allow-inspector",
    "--allow-wasi",
    "--allow-worker",
    "--allow-openssl-store",
    "--allow-ffi",
  ];
}

export default Object.freeze({
  __proto__: null,
  isEnabled: () => enabled,
  isAuditMode: () => audit,
  has,
  drop,
  check,
  accessError,
  publish,
  availableFlags,
});
