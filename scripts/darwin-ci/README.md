# darwin CI agents

Provisioning for the macOS test agents.

Two modes:

- `tart`: for Apple Silicon hosts with memory to spare. The host runs only
  `buildkite-agent` and [Tart](https://tart.run); every job runs in a
  fresh macOS guest cloned from a baked image and deleted afterwards.
- `bare`: for Intel hosts (Tart cannot virtualize macOS on Intel) and small
  Apple Silicon hosts. Jobs run on the host itself, as the CI user.

Agents tag themselves `os=darwin arch=... release=<macOS major> release-tier=...`
and `.buildkite/ci.ts` selects on those. In tart mode `release` is the
guest's macOS version, and a guest cannot be newer than its host.

## Fleets

A host of either mode belongs to one fleet. On a `protected` host,
`hooks/pre-bootstrap` refuses any other job; the reason is in the agent's log.

| `--fleet`   | Queue                   | Runs                                   |
| ----------- | ----------------------- | -------------------------------------- |
| `protected` | `test-darwin-protected` | commits of `main` and `release/bun-v*` |
| `open`      | `test-darwin`           | everything else                        |

`hasProtectedDarwinFleet` in `.buildkite/ci.ts` sends those branches to their
queue. Provision the `protected` hosts first, then turn it on in `main` and in
each release branch that is still built. They only take commits that have it on.

Only a freshly imaged host can join the `protected` fleet.

A build of one of those branches has its macOS jobs refused when its commit is not
among the branch's last 2000 first-parent commits, or when it is not on the `bun`
pipeline. Build such a commit under another branch name.

## Layout

```
host.sh            first contact: installs brew and bun, then runs `main.ts provision`
main.ts            provision | setup-user | bake | install-agent | agent-flags
lib/               host hardening, tailscale, the unprivileged CI user, tart, bake, agent config
hooks/             agent hooks for tart hosts (pre-bootstrap, environment, checkout, command, pre-exit)
hooks-bare/        agent hooks for bare hosts (pre-bootstrap)
guest/bake.sh      runs inside the guest once, at bake time
guest/job.sh       runs inside the guest for every job
```

`provision <hostname> tart` disables remote management, makes sshd key-only,
joins the tailnet, installs `buildkite-agent` and Tart, creates an
unprivileged auto-login user (Virtualization.framework needs a console
session), bakes the guest image from a public base image plus the toolchain
script generated from `scripts/build/ci-images/spec.ts`, and starts the agent as that user with `hooks/` as
its hooks path. It asks for one reboot the first time and is re-run after it.

`provision <hostname> bare` does the same host and user setup, then runs that
generated script on the host and starts the agent as that user. Jobs use the Rust
toolchain it installed, so re-run it when toolchain pins move. An `open` host on
a beta macOS joins `test-darwin-beta`.

Both stop the host's current agent, so it takes no job until they finish.
`scripts/agent.ts install` is for the Macs of other queues, and would replace it.

The script is `build/ci-images/darwin-<arch>/bootstrap.sh`, written by
`scripts/build/ci-images/spec.ts` from a checkout of `--ref` on the host.
The versions it installs are the ones every other CI machine gets.

`bake` is safe on a live host: it builds a staging image and swaps it in only
after the toolchain verifies, under the same lock the command hook clones
with. Re-run it when toolchain pins move.

Everything here runs on whatever bun `host.sh` pinned when it last ran on the
host, so it sticks to `Bun.spawn` with argv arrays and stays off `Bun.$`.

A tart host fetches a job's commit, and only the guest checks it out. Repository
hooks, plugins and `artifact_paths` do not apply. A host of either mode
refuses a job with an environment variable other than Buildkite's own and
`jobVariables` in `lib/config.ts`, as they were when it was provisioned.
`hooks/annotate-failure` is a link to the repository's pre-exit hook, copied when
the host is provisioned.

## Bringing up a host

Prerequisites on a freshly imaged host: an admin account you can ssh into
with a key, passwordless sudo for it, the host's address on the agent
token's IP allowlist, and the agent token written to the root-only file named
in `lib/config.ts` (or `DARWIN_CI_TOKEN_FILE`).

```sh
scp -r scripts/darwin-ci <admin>@<host>:
ssh <admin>@<host> 'darwin-ci/host.sh <hostname> <tart|bare> --fleet <open|protected> --tags <tailscale tags>'
```

Approve the Tailscale login it prints, reboot when it asks, run the same
command again, and check the agent appears under its fleet's queue.

## Removing a host

Unload the agent (`launchctl bootout` the `com.buildkite.buildkite-agent`
job, `buildkite-agent` on a bare host), drop the host from the token allowlist and the tailnet, and release it.
Nothing on a host needs preserving.
