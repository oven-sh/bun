// https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/process-release.js and
// https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/install.js

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Options } from "./options.ts";
import { GypError, Unsupported } from "./python.ts";

/** What node-gyp reads from the `process` that it runs in. */
export type Runtime = {
  version: string;
  arch: string;
  release: { name: string; headersUrl?: string };
  config: { variables: Record<string, unknown>; target_defaults?: Record<string, unknown> };
};

/** The directory is shared with the node-gyp package, which has this number in its package.json. */
const installVersion = 11;

export const expandHome = (path: string) => path.replace(/^~/, homedir());

export function releaseOf(options: Options, runtime: Runtime) {
  const requested = String(options.target || runtime.version);
  const [, version, major, prerelease] =
    /^v?((\d+)\.\d+\.\d+(?:-([\dA-Za-z.-]+))?)(?:\+[\dA-Za-z.-]+)?$/.exec(requested.trim()) ?? [];
  if (version === undefined && !options.nodedir) throw new GypError(`Invalid version number: ${requested}`);
  if (version === undefined || Number(major) < 4) throw new Unsupported(`the target ${requested}`);

  const own = "v" + version === runtime.version ? runtime.release : undefined;
  const name = own?.name ?? "node";
  const distUrl = options["dist-url"] || options.disturl || process.env.NODEJS_ORG_MIRROR;
  const baseUrl = String(distUrl || "https://nodejs.org/dist").replace(/\/+$/, "");
  const tarballUrl =
    (!distUrl && own?.headersUrl) ||
    `${baseUrl}/v${version}/${name}-v${version}${prerelease === undefined ? "-headers" : ""}.tar.gz`;
  return {
    version,
    name,
    tarballUrl,
    isPre: prerelease?.split(".")[0] === "pre",
    versionDir: (name !== "node" ? name + "-" : "") + version,
  };
}

/** The URL of a mirror can have credentials in any part, so no message has it. */
async function download(url: string, { proxy, noproxy, cafile }: Options) {
  if (noproxy) throw new Unsupported("--noproxy");
  const tls = cafile ? { ca: readFileSync(cafile, "utf8") } : undefined;
  console.error(`Downloading ${basename(url)}`);
  for (let retriesLeft = 3; ; retriesLeft--) {
    let reason: string;
    try {
      const response = await fetch(url, { proxy: proxy || undefined, tls });
      if (response.status === 200) return await response.bytes();
      reason = `status ${response.status}`;
      if (response.status < 500) retriesLeft = 0;
    } catch (error) {
      reason = (error as NodeJS.ErrnoException).code ?? (error as Error).name;
    }
    if (retriesLeft === 0) throw new GypError(`Could not download ${basename(url)}: ${reason}`);
    await Bun.sleep(600 / retriesLeft ** 2);
  }
}

async function downloadVerified(tarballUrl: string, options: Options) {
  if (!/^https?:$/.test(URL.parse(tarballUrl)?.protocol ?? "")) {
    throw new GypError("The URL to download the headers from is not a valid http: or https: URL");
  }
  const [tarball, shasums] = await Promise.all([
    download(tarballUrl, options),
    download(new URL("SHASUMS256.txt", tarballUrl).href, options),
  ]);
  const name = basename(tarballUrl);
  const expected = Buffer.from(shasums)
    .toString()
    .split("\n")
    .map(line => line.trim().split(/\s+/))
    .find(([, file]) => file?.replace(/^\.\//, "") === name)?.[0];
  const actual = Bun.SHA256.hash(tarball, "hex");
  if (actual !== expected) throw new GypError(`${name} has the checksum ${actual}, but SHASUMS256.txt has ${expected}`);
  return tarball;
}

/** Another install can be compiling against the same directory. */
function writeAtomically(path: string, contents: Uint8Array | string) {
  const temporary = `${path}.${crypto.randomUUID()}`;
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(temporary, contents);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function unpack(tarball: Uint8Array, directory: string) {
  const files = await new Bun.Archive(tarball).files(["*/**/*.h", "*/**/*.gypi"]);
  if (files.size === 0) throw new GypError("The headers tarball has no headers");
  const outside = files.keys().find(path => path.split("/").includes(".."));
  if (outside !== undefined) throw new GypError(`The headers tarball has an entry outside of it: ${outside}`);
  const marker = join(directory, "installVersion");
  rmSync(marker, { force: true });
  for (const [path, file] of files) writeAtomically(join(directory, ...path.split("/").slice(1)), await file.bytes());
  writeAtomically(marker, installVersion + "\n");
}

/** Returns the directory that has `include/node`. */
export async function ensureHeaders(options: Options, release: ReturnType<typeof releaseOf>) {
  if (release.isPre) throw new GypError('"pre" versions of node cannot be installed, use the --nodedir flag instead');
  const devDir = options.devdir
    ? expandHome(options.devdir)
    : join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "node-gyp");
  const directory = resolve(devDir, release.versionDir);
  const marker = join(directory, "installVersion");
  if (!options.tarball && existsSync(marker) && parseInt(readFileSync(marker, "utf8")) >= installVersion) {
    return directory;
  }

  const tarball = options.tarball ? readFileSync(options.tarball) : await downloadVerified(release.tarballUrl, options);
  try {
    await unpack(tarball, directory);
    return directory;
  } catch (error) {
    if (!["EACCES", "EROFS"].includes((error as NodeJS.ErrnoException).code!)) throw error;
  }
  // node-gyp uses $TMPDIR/.node-gyp, where another user can have put headers.
  const local = resolve("build", "node-gyp", release.versionDir);
  await unpack(tarball, local);
  return local;
}
