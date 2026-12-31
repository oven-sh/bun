#!/usr/bin/env node

// The cloud side of CI's machine images (scripts/build/ci-images): whether an
// image exists, waiting for one, and baking a Windows one. These only work in
// CI: a Buildkite job's token is what signs in to the clouds.
//
//   bake-image --key=<image key> --name=<image name>
//     Bake a Windows image on Azure with Packer, from the bake directory
//     build/ci-images/<key>/ that it generates from the checkout,
//     and publish the record the bake wrote. This has to be the
//     step's only command: see bakeWindowsImage.
//   wait-image --os=<linux|windows> --name=<image name> [--timeout-minutes=N] [--baked-by=<pipeline>]
//     Block until the image of that name can be booted. --baked-by names another
//     pipeline that bakes it, whose build may not have started yet.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { getArch, request, requireCommand, run } from "./agent.ts";
import {
  bakeDirectory,
  generateImage,
  imageKey,
  imageRecordName,
  images,
  packerVariables,
  pins,
  windowsBake,
} from "./build/ci-images/spec.ts";
import { downloadWithRetry } from "./build/download.ts";
import { getEnv, getSecret } from "./buildkite.ts";

/**
 * `failed` is an image that holds its name and will never boot. A failed
 * Linux image is replaced when the next bake of the name finishes; a failed
 * Windows version is deleted by the next bake.
 */
export type ImageState = "available" | "pending" | "failed" | "missing";

/** With `hasImagesPipeline` (.buildkite/ci.ts), of an image baked by a branch other than main or a release. */
export const branchImagePrefix = "branch-";

interface AwsImage {
  ImageId: string;
  State: string;
}

/** A short-lived token from Buildkite that says which job this is, for `audience` to verify. */
function getOidcToken(audience: string, ...options: string[]): string {
  const { error, status, stdout, stderr } = spawnSync(
    requireCommand("buildkite-agent"),
    ["oidc", "request-token", "--audience", audience, ...options],
    { encoding: "utf8" },
  );
  if (error || status !== 0) {
    throw new Error(`buildkite-agent oidc request-token failed: ${stderr?.trim() ?? error?.message}`, { cause: error });
  }
  return stdout.trim();
}

function getLinuxImageState(name: string): ImageState {
  // The aws CLI exchanges the token in this file for the role's credentials.
  const tokenPath = join(tmpdir(), "aws-web-identity-token");
  writeFileSync(tokenPath, getOidcToken("sts.amazonaws.com"), { mode: 0o600 });
  const { error, status, stdout, stderr } = spawnSync(
    requireCommand("aws"),
    ["ec2", "describe-images", "--owners", "self", "--filters", `Name=name,Values=${name}`, "--output", "json"],
    {
      encoding: "utf8",
      // The aws CLI gets these and nothing else of this job's environment.
      env: {
        AWS_ROLE_ARN: getSecret("EC2_ROLE_ARN"),
        AWS_WEB_IDENTITY_TOKEN_FILE: tokenPath,
        AWS_REGION: getSecret("EC2_REGION"),
      },
    },
  );
  if (error || status !== 0) {
    // stderr is undefined when aws could not be started; `error` says why.
    throw new Error(`aws ec2 describe-images failed: ${stderr?.trim() ?? error?.message}`, { cause: error });
  }
  const { Images } = JSON.parse(stdout) as { Images: AwsImage[] };
  const states = new Set(Images.map(({ State }) => State));
  if (states.has("available")) return "available";
  if (states.has("pending")) return "pending";
  return states.size ? "failed" : "missing";
}

const azureAttempts = 5;

/**
 * `request()` names the URL in its error, and Azure's name the tenant or the
 * subscription. This has the status and what came with it: the body of the
 * response, or why there was none.
 */
function azureError(what: string, { error, status }: Awaited<ReturnType<typeof request>>): Error {
  return new Error(`${what}: ${status ?? "no response"}`, { cause: error?.cause });
}

type Azure = {
  token: string;
  subscriptionId: string;
  resourceGroup: string;
  galleryName: string;
  location: string;
};

/** Azure compares a token's subject with one string, so the subject is the pipeline's id and not Buildkite's default. */
function getAzureOidcToken(...options: string[]): string {
  return getOidcToken("api://AzureADTokenExchange", "--subject-claim", "pipeline_id", ...options);
}

function getGallerySecret(name: string, secret: "RESOURCE_GROUP" | "GALLERY_NAME" | "BAKE_IMAGES_CLIENT_ID"): string {
  return getSecret(name.startsWith(branchImagePrefix) ? `AZURE_BRANCH_${secret}` : `AZURE_${secret}`);
}

async function getAzure(clientId: string, name: string): Promise<Azure> {
  const tenantId = getSecret("AZURE_TENANT_ID");
  const response = await request(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: getAzureOidcToken(),
      scope: "https://management.azure.com/.default",
    }).toString(),
    json: true,
    attempts: azureAttempts,
  });
  if (response.error) {
    // Without the body of a response, which can name the client.
    throw response.status
      ? new Error(`Azure auth failed: ${response.status}`)
      : azureError("Azure auth failed", response);
  }
  const { access_token: token } = response.body as { access_token: string };
  return {
    token,
    subscriptionId: getSecret("AZURE_SUBSCRIPTION_ID"),
    resourceGroup: getGallerySecret(name, "RESOURCE_GROUP"),
    galleryName: getGallerySecret(name, "GALLERY_NAME"),
    location: getSecret("AZURE_LOCATION"),
  };
}

/** A request to the gallery image definition `name`, or to a path under it. */
function galleryRequest(azure: Azure, name: string, path: string, init?: { method: string; body?: string }) {
  const { subscriptionId, resourceGroup, galleryName, token } = azure;
  const definition = `/subscriptions/${subscriptionId}/resourceGroups/${resourceGroup}/providers/Microsoft.Compute/galleries/${galleryName}/images/${name}`;
  return request(`https://management.azure.com${definition}${path}?api-version=2024-03-03`, {
    ...init,
    headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
    attempts: azureAttempts,
  });
}

/** Packer publishes a Windows image as one fixed version of the gallery image definition named after it. */
const galleryVersion = `/versions/${windowsBake.galleryVersion}`;

async function getWindowsImageState(azure: Azure, name: string): Promise<ImageState> {
  const response = await galleryRequest(azure, name, galleryVersion);
  if (response.status === 404) {
    return "missing";
  }
  if (response.error) {
    throw azureError(`Azure gallery lookup of ${name} failed`, response);
  }
  const { properties } = JSON.parse(response.body as string) as { properties: { provisioningState: string } };
  switch (properties.provisioningState) {
    case "Succeeded":
      return "available";
    case "Failed":
      return "failed";
    default:
      return "pending";
  }
}

export async function getImageState(os: "linux" | "windows", name: string): Promise<ImageState> {
  return os === "windows"
    ? getWindowsImageState(await getAzure(getSecret("AZURE_LIST_IMAGES_CLIENT_ID"), name), name)
    : getLinuxImageState(name);
}

async function waitImage(
  os: "linux" | "windows",
  name: string,
  timeoutMinutes: number,
  bakedBy?: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMinutes * 60_000;
  let lastState: ImageState | undefined;
  let wasMissing = false;
  console.log(`Waiting for image ${name}...`);
  if (bakedBy) {
    console.log(`This build does not bake it: start or check a ${bakedBy} build of this commit.`);
  }
  while (Date.now() < deadline) {
    const state = await getImageState(os, name);
    if (state !== lastState) {
      console.log(`${new Date().toISOString()} ${name}: ${state}`);
    }
    if (state === "available") {
      return;
    }
    // An earlier bake's failure holds the name until the other pipeline deletes it, which reads as pending, then missing.
    const isEarlierBake = !!bakedBy && (state === "failed" ? (lastState ?? state) === state : !wasMissing);
    // A bake that was started and then failed or was discarded; the build is annotated with why.
    if (!isEarlierBake && (state === "failed" || (state === "missing" && lastState === "pending"))) {
      throw new Error(`Image ${name} will not become available (${state})`);
    }
    lastState = state;
    wasMissing ||= state === "missing";
    await new Promise(done => setTimeout(done, 30_000));
  }
  throw new Error(`Image ${name} was not available after ${timeoutMinutes} minutes (last state: ${lastState})`);
}

async function downloadHashicorp(
  product: string,
  { version, sha256 }: { version: string; sha256: Record<"x64" | "aarch64", string> },
): Promise<string> {
  const arch = getArch();
  const url = `https://releases.hashicorp.com/${product}/${version}/${product}_${version}_linux_${arch === "x64" ? "amd64" : "arm64"}.zip`;
  console.log(`[packer] Downloading ${product} ${version}...`);
  const directory = mkdtempSync(join(tmpdir(), `${product}-`));
  const zipPath = join(directory, "release.zip");
  await downloadWithRetry(url, zipPath, undefined, sha256[arch]);
  await run(["unzip", "-q", zipPath, "-d", directory]);
  return directory;
}

/** The pinned Packer and its plugin: whatever `packer` the machine has is not what the image was hashed with. */
async function installPacker(): Promise<string> {
  const packer = join(await downloadHashicorp("packer", pins.packer), "packer");

  const { source, version } = pins.packerAzurePlugin;
  const directory = await downloadHashicorp("packer-plugin-azure", pins.packerAzurePlugin);
  // The name ends with the plugin API's version and the platform.
  const prefix = `packer-plugin-azure_v${version}_`;
  const names = readdirSync(directory);
  const plugin = names.find(name => name.startsWith(prefix));
  if (!plugin) {
    throw new Error(`packer-plugin-azure ${version} has no "${prefix}*", only: ${names.join(", ")}`);
  }
  // `packer build` inherits this too.
  process.env.PACKER_PLUGIN_PATH = join(directory, "plugins");
  await run([packer, "plugins", "install", "--path", join(directory, plugin), source]);
  return packer;
}

/**
 * Packer creates the VM, uploads the bake directory, runs bootstrap.ps1, runs
 * Sysprep and publishes to the gallery.
 *
 * The step runs this and nothing else. When a step has several commands the
 * agent runs them in a shell, and a cancel ends that shell without this
 * process or Packer ever seeing the signal, so Packer deletes nothing and the
 * VM it made keeps its cores until someone removes it by hand. So the upload
 * after the bake happens in here.
 */
async function bakeWindowsImage(key: string, name: string, timeoutMinutes: number): Promise<void> {
  const image = images.find(image => imageKey(image) === key);
  if (image?.os !== "windows") {
    throw new Error(`No Windows image named ${key}`);
  }
  const { directory, name: generatedName } = generateImage(image, process.cwd());
  if (name !== generatedName && name !== branchImagePrefix + generatedName) {
    throw new Error(`This checkout bakes ${generatedName}, not ${name}`);
  }
  const clientId = getGallerySecret(name, "BAKE_IMAGES_CLIENT_ID");
  const azure = await getAzure(clientId, name);

  const state = await getWindowsImageState(azure, name);
  if (state === "available") {
    console.log(`[packer] ${name} already exists`);
    return;
  }
  if (state === "pending") {
    // Another build found the name missing at the same time and is baking it.
    await waitImage("windows", name, timeoutMinutes);
    return;
  }

  console.log(`[packer] Ensuring gallery image definition: ${name}`);
  const definition = await galleryRequest(azure, name, "", {
    method: "PUT",
    body: JSON.stringify({
      location: azure.location,
      properties: {
        osType: "Windows",
        osState: "Generalized",
        hyperVGeneration: "V2",
        architecture: image.arch === "aarch64" ? "Arm64" : "x64",
        identifier: { publisher: "bun", offer: `windows-${image.arch}-ci`, sku: name },
        features: [
          { name: "DiskControllerTypes", value: "SCSI, NVMe" },
          { name: "SecurityType", value: "TrustedLaunch" },
        ],
      },
    }),
  });
  if (definition.error && definition.status !== 409) {
    throw azureError("Failed to create gallery image definition", definition);
  }

  if (state === "failed") {
    // Packer refuses to publish over a version that exists, and this one never became an image.
    console.log(`[packer] Deleting the failed version of ${name}`);
    const deleted = await galleryRequest(azure, name, galleryVersion, { method: "DELETE" });
    if (deleted.error) {
      throw azureError(`Failed to delete the failed version of ${name}`, deleted);
    }
    while ((await getWindowsImageState(azure, name)) !== "missing") {
      await new Promise(done => setTimeout(done, 10_000));
    }
  }

  const packer = await installPacker();
  const template = join(directory, "image.pkr.hcl");

  const values: Record<(typeof packerVariables)[number], string> = {
    client_id: clientId,
    // Packer signs in with it again each time Azure's access runs out, after an hour or more.
    // Two hours is the longest Buildkite makes a token last.
    client_jwt: getAzureOidcToken("--lifetime", `${2 * 60 * 60}`),
    subscription_id: azure.subscriptionId,
    tenant_id: getSecret("AZURE_TENANT_ID"),
    // Its own resource group, in a region where the bake's VM does not
    // compete with CI's machines for quota.
    resource_group: `${azure.resourceGroup}-PACKER`,
    gallery_resource_group: azure.resourceGroup,
    gallery_name: azure.galleryName,
    location: azure.location,
    image_name: name,
    bake_directory: directory,
    repo_commit: getEnv("BUILDKITE_COMMIT"),
  };
  const args = ["build", ...packerVariables.flatMap(variable => ["-var", `${variable}=${values[variable]}`]), template];

  // Packer deletes the VM, disk and network it created when it is
  // interrupted, but only if the signal reaches it and it is given the time:
  // run() does not forward signals, so this spawns it directly.
  console.log(`[packer] Baking ${name}`);
  const child = spawn(packer, args, { stdio: "inherit" });
  let cancelled = false;
  const forward = (signal: NodeJS.Signals) => {
    cancelled = true;
    console.log(`[packer] received ${signal}, forwarding to packer for Azure cleanup...`);
    child.kill(signal);
  };
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>(done =>
    child.on("close", (c, s) => done([c, s])),
  );
  process.off("SIGINT", forward);
  process.off("SIGTERM", forward);
  if (cancelled) {
    process.exit(1);
  }
  if (code !== 0) {
    throw new Error(`packer build exited with ${signal ? `signal ${signal}` : `code ${code}`}`);
  }
  console.log(`[packer] Baked ${name}`);
  // What the bake installed, to read from the build's page without starting a machine from the image.
  await run(["buildkite-agent", "artifact", "upload", `${bakeDirectory(key)}/${imageRecordName}`]);
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "baked-by": { type: "string" },
      "key": { type: "string" },
      "name": { type: "string" },
      "os": { type: "string" },
      "timeout-minutes": { type: "string" },
    },
  });
  const [command] = positionals;
  const { key, name, os } = values;
  const timeoutMinutes = parseInt(values["timeout-minutes"] ?? "");

  if (command === "wait-image" && name && (os === "linux" || os === "windows") && timeoutMinutes) {
    await waitImage(os, name, timeoutMinutes, values["baked-by"]);
    return;
  }
  if (command === "bake-image" && key && name && timeoutMinutes) {
    await bakeWindowsImage(key, name, timeoutMinutes);
    return;
  }

  const scriptPath = relative(process.cwd(), fileURLToPath(import.meta.url));
  throw new Error(
    `Usage: ./${scriptPath} bake-image --key=<image key> --name=<image name> --timeout-minutes=N\n` +
      `       ./${scriptPath} wait-image --os=<linux|windows> --name=<image name> --timeout-minutes=N [--baked-by=<pipeline>]`,
  );
}

if (import.meta.main) {
  await main();
}
