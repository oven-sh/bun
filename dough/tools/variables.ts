// What a program may expect to find in its environment, going by the names in its text
import { lstatSync, readdirSync, readFileSync } from "node:fs";

const VALUES: [RegExp, string][] = [
  [/PROXY|^NODE_|^BUN_|^DOUGH_|^LD_|SSL|TLS|CERT|PRIVATE_KEY|PUBLIC_KEY|^HOSTNAME$|^USER$/, ""],
  [/MONGO.*(URL|URI)$/, "mongodb://db:27017/app"], [/(REDIS|CACHE|VALKEY).*(URL|URI)$/, "redis://cache:6379"], [/(DATABASE|POSTGRES|PG|DB).*(URL|URI|DSN)$/, "postgres://app:app@db:5432/app"],
  [/(URL|URI|ENDPOINT|ORIGIN|UPSTREAM)$/, "https://api.example.com"], [/^HOST$/, "0.0.0.0"], [/HOST$/, "db"],
  [/MONGO.*PORT$/, "27017"], [/REDIS.*PORT$/, "6379"], [/(DATABASE|POSTGRES|PG|DB).*PORT$/, "5432"], [/PORT$/, "3000"],
  [/(SECRET|KEY|TOKEN|PASSWORD|PASS|SALT)$/, "0123456789abcdef".repeat(4)], [/(EMAIL|FROM)$/, "a@example.com"], [/(USER|NAME|DB|DATABASE|_ID|BUCKET|REGION)$/, "app"],
];

function filesIn(path: string): string[] {
  if (path.endsWith("/") || path.includes("/node_modules")) return [];
  return lstatSync(path).isDirectory() ? readdirSync(path).flatMap(name => filesIn(path + "/" + name)) : /\.[cm]?[jt]sx?$/.test(path) ? [path] : [];
}

export const variablesFor = (readable: string[]): Record<string, string> => variablesIn(readable.flatMap(filesIn).slice(0, 2000).map(file => readFileSync(file, "latin1")));

export function variablesIn(texts: string[]): Record<string, string> {
  const made: Record<string, string> = {};
  for (const text of texts) {
    for (const [name] of /\benv\b/i.test(text) ? text.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*\b/g) : []) made[name] ??= VALUES.find(([pattern]) => pattern.test(name))?.[1] ?? "";
  }
  return Object.fromEntries(Object.entries(made).filter(([, value]) => value !== "").slice(0, 200));
}
