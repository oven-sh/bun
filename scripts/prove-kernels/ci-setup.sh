#!/bin/bash
# What ci.py needs on Ubuntu 24.04 on top of .github/actions/rust-lint-setup.
set -euo pipefail
cd "$(dirname "$0")"
sudo apt-get install -y -qq --no-install-recommends \
  qemu-user libstdc++-14-dev libstdc++-13-dev-arm64-cross libc6-dev-arm64-cross

# The very clang that builds releases. The linker and the demangler are those of apt.llvm.org.
read -r version sha256 < <(bun -p 'const { llvm } = require("../build/ci-images/spec.ts").pins; `${llvm.version} ${llvm.sha256.x64}`')
major=${version%%.*} root=LLVM-$version-Linux-X64
curl -fsSL --retry 5 -o "$RUNNER_TEMP/llvm.tar.xz" \
  "https://github.com/llvm/llvm-project/releases/download/llvmorg-$version/$root.tar.xz"
echo "$sha256  $RUNNER_TEMP/llvm.tar.xz" | sha256sum --check --quiet
tar -C "$RUNNER_TEMP" -I 'xz -T0' -xf "$RUNNER_TEMP/llvm.tar.xz" "$root"/{bin/clang{,++,-$major},lib/clang/$major/include}
rm "$RUNNER_TEMP/llvm.tar.xz"

python3 -m venv "$RUNNER_TEMP/venv"
"$RUNNER_TEMP/venv/bin/pip" install -q --only-binary :all: -r requirements.txt
# The last comes first.
printf '%s\n' "/usr/lib/llvm-$major/bin" "$RUNNER_TEMP/$root/bin" "$RUNNER_TEMP/venv/bin" >> "$GITHUB_PATH"
