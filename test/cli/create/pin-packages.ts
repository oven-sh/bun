// Pins what `bun create` installs in the build cases of create-jsx.test.ts: `bun bd test/cli/create/pin-packages.ts`.
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Packument {
  "dist-tags": Record<string, string>;
  versions: Record<string, { devDependencies?: unknown; dist: { integrity: string } }>;
}

// The `name@version` of each row in the bun.lock that `bun create <entry>` writes for a copy of `project`.
async function installedBy(project: string, copy: string, entry: string) {
  const dir = mkdtempSync(join(tmpdir(), "pin-packages-"));
  cpSync(join(import.meta.dir, project), join(dir, copy), { recursive: true });
  const proc = Bun.spawn([process.execPath, "create", entry], {
    cwd: dir,
    env: { ...process.env, BUN_PORT: "0" },
    stdout: "pipe",
    stdin: "ignore",
    // One signal to the group also ends the `bun dev` and the server that `bun create` starts.
    detached: true,
  });
  let stdout = "";
  for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
    stdout += chunk;
    if (stdout.includes("http://")) break;
  }
  const serverIsUp = stdout.includes("http://");
  if (serverIsUp) process.kill(-proc.pid);
  await proc.exited;
  if (!serverIsUp) throw new Error(`bun create ${entry} ended before its server was up:\n${stdout}`);

  const lockfile = Bun.JSONC.parse(readFileSync(join(dir, "bun.lock"), "utf8")) as {
    packages: Record<string, [spec: string, registry?: unknown]>;
  };
  rmSync(dir, { recursive: true, force: true });
  return Object.values(lockfile.packages).map(([spec, registry]) => {
    // Only the row of a registry package has a URL, or "", in second place.
    if (typeof registry !== "string") throw new Error(`${spec} is not from a registry, so it cannot be pinned`);
    return spec;
  });
}

const pinned = new Map<string, Set<string>>();
for (const spec of [
  ...(await installedBy("react-spa-no-tailwind", "", "./index.jsx")),
  ...(await installedBy("tailwind.tsx", "index.tsx", "./index.tsx")),
]) {
  const at = spec.lastIndexOf("@");
  const name = spec.slice(0, at);
  pinned.set(name, (pinned.get(name) ?? new Set()).add(spec.slice(at + 1)));
}

const registry: Record<string, object> = {};
for (const name of [...pinned.keys()].sort()) {
  const response = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}`, {
    headers: { accept: "application/vnd.npm.install-v1+json" },
  });
  if (!response.ok) throw new Error(`GET ${response.url} - ${response.status}`);
  const packument = (await response.json()) as Packument;
  const versions = [...pinned.get(name)!].sort(Bun.semver.order);
  const tags = Object.entries(packument["dist-tags"]).filter(([, version]) => versions.includes(version));
  registry[name] = {
    name,
    "dist-tags": { latest: versions.at(-1), ...Object.fromEntries(tags.sort()) },
    versions: Object.fromEntries(
      versions.map(version => {
        if (!Object.hasOwn(packument.versions, version)) throw new Error(`npm has no ${name}@${version}`);
        // Without `dist.tarball` an install asks its own registry for the tarball. That of the test redirects to npm.
        const { devDependencies, dist, ...rest } = packument.versions[version];
        return [version, { ...rest, dist: { integrity: dist.integrity } }];
      }),
    ),
  };
}

await Bun.write(join(import.meta.dir, "pinned-packages.json"), JSON.stringify(registry, null, 2) + "\n");
for (const [name, versions] of pinned) console.log([...versions].map(version => `${name}@${version}`).join(" "));
