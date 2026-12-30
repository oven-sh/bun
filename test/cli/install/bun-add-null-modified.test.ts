import { spawn } from "bun";
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// The registry sends a top-level `"modified": null` in package manifests, as the Check Point
// Artifactory does. Bun must read the manifest and go on to the tarball, not fail the parse.
test("bun add accepts a manifest whose top-level modified is null", async () => {
  const requested: string[] = [];
  await using server = Bun.serve({
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      requested.push(path);
      if (path === "/null-modified") {
        return Response.json({
          name: "null-modified",
          modified: null,
          "dist-tags": { latest: "1.0.0" },
          versions: {
            "1.0.0": {
              name: "null-modified",
              version: "1.0.0",
              dist: { tarball: `${server.url}null-modified/-/null-modified-1.0.0.tgz`, shasum: "0".repeat(40) },
            },
          },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });

  using dir = tempDir("bun-add-null-modified", { "package.json": JSON.stringify({ name: "app", version: "1.0.0" }) });

  await using proc = spawn({
    cmd: [bunExe(), "add", "null-modified@1.0.0", "--dry-run"],
    cwd: String(dir),
    env: { ...bunEnv, BUN_CONFIG_REGISTRY: server.url.href },
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = await new Response(proc.stderr).text();

  expect(stderr).not.toContain("PackageFailedToParse");
  expect(requested).toContain("/null-modified");
});
