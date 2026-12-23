# Engine archives

The engine is `vendor/jsc` and ICU. Compiling it takes about five minutes on 16 cores, so a build first looks for an
archive of what that compile writes. Every other command of the build is the same either way.

| Build                                           | Engine                                         |
| ----------------------------------------------- | ---------------------------------------------- |
| `vendor/jsc` and its flags as on `main`         | unpacked from the store                        |
| Edited, not published yet, or store not reached | compiled, which needs `perl`                   |
| A release, a canary, or `--engine-store=off`    | compiled                                       |
| `--webkit=prebuilt`                             | oven-sh/WebKit's tarball; ignores `vendor/jsc` |

All but the last need `python3`. If an archive cannot be downloaded or does not fit, the build says so and compiles.

An archive's debug info names CI's checkout. `.vscode/launch.json` maps it; in a bare lldb, run
`settings set target.source-map /var/lib/buildkite-agent/build <your checkout>`.

## Keys

`engine-cache.ts` computes the key at configure. It is never committed. `engine-key.txt` in the build directory is what
was hashed: compare two to see why a build missed.

- CI's builds hash the sources, every command, the compiler and the image.
- Developers' builds hash the sources, the flags and the scripts that write the commands, and not where the tools are.
  So they find what CI cross-compiled for them: `getDeveloperEngines()` in `.buildkite/ci.ts` lists the profiles.

## The store

The store is the releases of [oven-sh/bun-jsc-builds](https://github.com/oven-sh/bun-jsc-builds), which has no sources
and takes no pull requests. It is another repository so that what writes to it cannot change Bun's own releases.

Each key has a release, `engine-<key>`, with the archive, its signed record and a link to the commit it was built from.
Any release can be deleted, as a whole: builds that wanted it compile, and the next push publishes what `main` needs.

## Trust

A build takes an archive only if a key in `engine-store.json` signed its sha256 for this build's key. Writing to the
store is not enough to get code into a build. The signing key is: it reaches pull requests and developers' machines.
What is published to users compiles the engine: releases, and canaries, which are CI's builds of `main`.

To replace the signing key, list both public keys, change the secret, then remove the old one: the next run publishes
again. To withdraw a key, remove it. A checkout with that commit stops using its archives, cached ones too.

Older checkouts and branches still trust a withdrawn key. So if one leaks, also replace the app's private key, delete the
store's releases, and have developers delete `engine` in the build cache and their build directories.

## Setting up the store

The store is off, and every clean build compiles the engine, until `engine-store.json` lists a public key. Steps 1 and 2
need an owner of oven-sh. Steps 4 and 5 need an administrator of Bun's Buildkite organization, or a maintainer of its
cluster who may create pipelines.

1. Create the public repository `oven-sh/bun-jsc-builds` with a README: a release's tag needs a commit. Leave immutable
   releases off, since files are added to a release after it is published.
2. [Create a GitHub App](https://github.com/organizations/oven-sh/settings/apps/new) with no webhook and the repository
   permission **Contents: Read and write**. Install it on that repository alone, and generate a private key (`app.pem`).
3. Make the signing key, outside the checkout. This needs OpenSSL, not the LibreSSL that macOS ships.

   ```sh
   openssl genpkey -algorithm ed25519 -out key.pem
   openssl pkey -in key.pem -pubout | sed -n 2p    # the public key
   ```

4. Create a Buildkite pipeline for oven-sh/bun, in the cluster of the main one. It builds pushes to `main` only (no pull
   requests, forks or tags), and neither skips nor cancels intermediate builds.

   ```yaml
   steps:
     # An older ci.ts ignores the flag, and would start the main pipeline's jobs here.
     - command: if test -f scripts/build/engine-store.json; then node .buildkite/ci.ts --engine-store; fi
       agents:
         queue: build-image
   ```

5. Create three secrets in that cluster:

   | Secret                                | Value                                       |
   | ------------------------------------- | ------------------------------------------- |
   | `ENGINE_STORE_SIGNING_KEY`            | what `sed -n 2p key.pem` prints             |
   | `ENGINE_STORE_APP_CLIENT_ID`          | the app's Client ID                         |
   | `ENGINE_STORE_APP_PRIVATE_KEY_BASE64` | what `openssl base64 -A -in app.pem` prints |

   Give each this access policy. It and step 4 are the boundary: a branch can edit any check in this repository, and a
   build started by hand can name any commit. So after a failure, retry the job or wait for the next push.

   ```yaml
   - pipeline_id: "<the new pipeline's ID>"
     build_branch: "main"
     build_source: "webhook"
   ```

6. Add the public key to `publicKeys` in `engine-store.json`.

## Checking a change to any of this

`[engine check]` in a commit's subject publishes every engine to a store that lasts for one build. It compares CI's
engines between two machines, and builds Bun from the developers' debug engines on Linux, macOS and Windows. It does
not upload to GitHub: `test/internal/build-engine-cache.test.ts` tests that against a stand-in.
