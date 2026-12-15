# Engine archives

The engine is `vendor/jsc` and ICU. Compiling it takes about five minutes on 16 cores, so a build first looks for an
archive of what that compile writes. Every other command of the build is the same either way.

| Build                                           | Engine                                         |
| ----------------------------------------------- | ---------------------------------------------- |
| `vendor/jsc` and its flags as on `main`         | unpacked from the store                        |
| Edited, not published yet, or store not reached | compiled, which needs `ruby` and `perl`        |
| A release, or `--engine-store=off`              | compiled                                       |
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

## Trust

A build takes an archive only if a key in `engine-store.json` signed its sha256 for this build's key. Writing to the
bucket is not enough to get code into a build. The signing key is: it reaches pull requests, canaries and developers'
machines, though not releases.

To replace the signing key, list both public keys, change the secret, then remove the old one: the next run publishes
again. To withdraw a key, remove it. Archives that machines have cached stop being used too.

## Setting up the store

While `url` in `engine-store.json` is `null`, every clean build compiles the engine.

1. Create an S3-compatible bucket that anyone can read over HTTPS and that answers 404, uncached, for a missing object.
   If objects expire, `*.json` has to go before `*.tar.gz`.
2. Make the signing key:

   ```sh
   openssl genpkey -algorithm ed25519 -out key.pem
   sed -n 2p key.pem                               # ENGINE_STORE_SIGNING_KEY
   openssl pkey -in key.pem -pubout | sed -n 2p    # the public key
   ```

3. Create a Buildkite pipeline whose step is `node .buildkite/ci.ts --engine-store`, served by the same agents as the
   main one. It builds pushes to `main` only (no pull requests, tags or builds started by hand, which can name any
   commit), and neither skips nor cancels intermediate builds.
4. Create the secrets `ENGINE_STORE_SIGNING_KEY`, `ENGINE_STORE_ENDPOINT`, `ENGINE_STORE_BUCKET`,
   `ENGINE_STORE_ACCESS_KEY_ID` and `ENGINE_STORE_SECRET_ACCESS_KEY`, readable by that pipeline alone. This and step 3
   are the boundary: a branch can edit any check in this repository.
5. Commit the bucket's URL and the public key to `engine-store.json`.

## Checking a change to any of this

`[engine check]` in a commit's subject publishes every engine to a store that lasts for one build. It compares CI's
engines between two machines, and builds Bun from the developers' debug engines on Linux, macOS and Windows.
