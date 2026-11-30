// Writes pinned-packages.json, the registry of the build cases in create-jsx.test.ts: what registry.npmjs.org answers
// today for each package that those cases install, with only the versions that an install takes today.
//
//   bun test/cli/create/pin-packages.ts
//
// When `bun create` installs another package or another range, give `installed` the same change and run this file.
// Then run the test: it downloads every pinned tarball.
import { join } from "node:path";

// What `bun create` passes to its two installs (src/runtime/cli/create/SourceFileProjectGenerator.rs) for
// ./react-spa-no-tailwind/index.jsx and for ./tailwind.tsx.
const installed = [
  "classnames",
  "tailwindcss",
  "bun-plugin-tailwind",
  "react-dom@19",
  "react@19",
  "@types/bun",
  "@types/react@19",
  "@types/react-dom@19",
];

type Ranges = Record<string, string>;
interface Version {
  deprecated?: string;
  dependencies?: Ranges;
  optionalDependencies?: Ranges;
  peerDependencies?: Ranges;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  devDependencies?: Ranges;
  dist: { integrity: string };
}
interface Packument {
  "dist-tags": Record<string, string>;
  versions: Record<string, Version>;
}

const packuments = new Map<string, Packument>();
// For each package, the versions to keep and the tags that a range named.
const pinned = new Map<string, { versions: Set<string>; tags: Record<string, string> }>();

async function packument(name: string) {
  let found = packuments.get(name);
  if (!found) {
    const response = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}`, {
      headers: { accept: "application/vnd.npm.install-v1+json" },
    });
    if (!response.ok) throw new Error(`GET ${response.url} - ${response.status}`);
    packuments.set(name, (found = (await response.json()) as Packument));
  }
  return found;
}

// The version that an install takes for `range`: the one that a tag names, else `latest` when it is in the range,
// else the newest one in the range. `*` is the range of a spec without one, and `latest` is in it as a prerelease
// too. A deprecated version counts only when every version in the range is deprecated.
function choose({ "dist-tags": tags, versions }: Packument, range: string): string | undefined {
  if (tags[range] !== undefined) return tags[range];
  const inRange = Object.keys(versions)
    .filter(version => Bun.semver.satisfies(version, range))
    .sort(Bun.semver.order)
    .reverse();
  const current = inRange.filter(version => !versions[version].deprecated);
  const latestIsInRange = range === "*" || inRange.includes(tags.latest);
  return latestIsInRange && !versions[tags.latest].deprecated ? tags.latest : (current[0] ?? inRange[0]);
}

// Pins the version that an install takes for `range`, and what that version needs.
async function pin(name: string, range: string) {
  const found = await packument(name);
  const version = choose(found, range);
  if (version === undefined) throw new Error(`No version of ${name} is in ${range}`);

  const ofName = pinned.get(name) ?? { versions: new Set(), tags: {} };
  pinned.set(name, ofName);
  if (found["dist-tags"][range] !== undefined) ofName.tags[range] = version;
  if (ofName.versions.has(version)) return;
  ofName.versions.add(version);

  const { dependencies, optionalDependencies, peerDependencies, peerDependenciesMeta } = found.versions[version];
  for (const [dependency, itsRange] of Object.entries({ ...dependencies, ...optionalDependencies })) {
    await pin(dependency, itsRange);
  }
  for (const [peer, itsRange] of Object.entries(peerDependencies ?? {})) {
    // An install leaves out an optional peer, and the peer `bun`: the runtime that runs is that package.
    if (peer !== "bun" && !peerDependenciesMeta?.[peer]?.optional) await pin(peer, itsRange);
  }
}

for (const spec of installed) {
  const at = spec.indexOf("@", 1);
  await pin(at === -1 ? spec : spec.slice(0, at), at === -1 ? "*" : spec.slice(at + 1));
}

const registry: Record<string, object> = {};
for (const name of [...pinned.keys()].sort()) {
  const versions = [...pinned.get(name)!.versions].sort(Bun.semver.order);
  registry[name] = {
    name,
    "dist-tags": { latest: versions.at(-1), ...pinned.get(name)!.tags },
    versions: Object.fromEntries(
      versions.map(version => {
        // An install of the package does not read its `devDependencies`. Of `dist` only the hash stays. bun.lock
        // leaves out the URL of a tarball at registry.npmjs.org, and the install that loads it builds the URL from
        // its own registry. So the registry of the test has to answer `<name>/-/<file>.tgz` in any case. It
        // redirects to registry.npmjs.org, and an install that finds no URL here asks it too.
        const { devDependencies, dist, ...rest } = packuments.get(name)!.versions[version];
        return [version, { ...rest, dist: { integrity: dist.integrity } }];
      }),
    ),
  };
}

await Bun.write(join(import.meta.dir, "pinned-packages.json"), JSON.stringify(registry, null, 2) + "\n");
for (const [name, { versions }] of pinned) console.log([...versions].map(version => `${name}@${version}`).join(" "));
