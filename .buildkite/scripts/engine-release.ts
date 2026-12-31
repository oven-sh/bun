/** Puts the files of one engine in a GitHub release of its own (scripts/build/ENGINE.md). */

import { createHash } from "node:crypto";
import { signAppJwt } from "./upload-release.ts";

export interface GithubApp {
  api: string;
  clientId: string;
  privateKey: Buffer;
}

export interface EngineRelease {
  repository: string;
  tag: string;
  name: string;
  body: string;
  /** Uploaded in this order. */
  files: [name: string, content: Blob][];
}

interface Release {
  assets_url: string;
  upload_url: string;
}

interface Asset {
  url: string;
  name: string;
  digest: string | null;
}

async function github<T>(token: string, method: string, url: string, body?: object): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: {
      "Accept": "application/vnd.github+json",
      "Authorization": `Bearer ${token}`,
      "Content-Type": body instanceof Blob ? "application/octet-stream" : "application/json",
      "X-GitHub-Api-Version": "2026-03-10",
    },
    ...(body && { body: body instanceof Blob ? body : JSON.stringify(body) }),
  });
  const { ok, status } = response;
  const text = await response.text();
  if (!ok) throw Object.assign(new Error(`${method} ${url}: HTTP ${status} ${text.slice(0, 500)}`), { status });
  return (status === 204 ? undefined : JSON.parse(text)) as T;
}

async function signIn({ api, clientId, privateKey }: GithubApp, repository: string): Promise<string> {
  const jwt = signAppJwt(clientId, privateKey);
  const { id } = await github<{ id: number }>(jwt, "GET", `${api}/repos/${repository}/installation`);
  const { token } = await github<{ token: string }>(jwt, "POST", `${api}/app/installations/${id}/access_tokens`, {
    repositories: [repository.split("/")[1]],
    permissions: { contents: "write" },
  });
  return token;
}

async function digestOf(content: Blob): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of content.stream()) hash.update(chunk);
  return `sha256:${hash.digest("hex")}`;
}

/** Carries on from wherever an earlier call stopped. */
export async function uploadRelease(
  app: GithubApp,
  { repository, tag, name, body, files }: EngineRelease,
): Promise<void> {
  const token = await signIn(app, repository);
  const releases = `${app.api}/repos/${repository}/releases`;
  const release = await github<Release>(token, "GET", `${releases}/tags/${tag}`).catch(error => {
    if (error.status !== 404) throw error;
    return github<Release>(token, "POST", releases, { tag_name: tag, name, body, make_latest: "false" });
  });
  const assets = await github<Asset[]>(token, "GET", `${release.assets_url}?per_page=100`);

  for (const [file, content] of files) {
    const digest = await digestOf(content);
    const existing = assets.find(asset => asset.name === file);
    if (existing?.digest === digest) continue;
    // GitHub overwrites nothing, not even the empty asset that a failed upload leaves.
    if (existing !== undefined) await github(token, "DELETE", existing.url);
    const uploaded = await github<Asset>(token, "POST", `${release.upload_url.split("{")[0]}?name=${file}`, content);
    if (uploaded.digest !== digest) throw new Error(`GitHub has ${file} as ${uploaded.digest}, not ${digest}`);
  }
}
