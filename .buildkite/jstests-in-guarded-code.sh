#!/bin/bash
# Not to land. WebKit's own tests, on a processor that enforces the marks: the runner of WebKit's CI does not.
set -euo pipefail
grep -qw bti /proc/cpuinfo
tag=$(head -1 scripts/build/deps/webkit.sha256 | sed -E 's#.*  (.*)/.*#\1#')
tarball=bun-webkit-linux-arm64-lto-hardened.tar.gz
sum=$(grep "/$tarball" scripts/build/deps/webkit.sha256 | cut -d' ' -f1)
work=$(mktemp -d -p /var/tmp)
cd "$work"
curl -fsSL -O "https://github.com/oven-sh/WebKit/releases/download/$tag/$tarball"
echo "$sum  $tarball" | sha256sum -c
tar -xzf $tarball bun-webkit/bin
git clone -q --depth 1 --filter=blob:none --no-checkout --branch "$tag" https://github.com/oven-sh/WebKit.git WebKit
cd WebKit
git sparse-checkout set --no-cone '/*' '!/Websites/' '!/ManualTests/' '!/WebDriverTests/' '!/Source/ThirdParty/' '!/LayoutTests/*' \
  /LayoutTests/jsc-layout-tests.yaml /LayoutTests/resources/ /LayoutTests/js/ /LayoutTests/fast/regex/ \
  /LayoutTests/imported/w3c/web-platform-tests/wasm/ /LayoutTests/imported/w3c/web-platform-tests/resources/
git checkout -q "$tag"

echo "--- executable mappings of jsc"
"$work/bun-webkit/bin/jsc" -e 'print(readFile("/proc/self/exe", "binary").length); for (const end = Date.now() + 2000; Date.now() < end; );' &
sleep 1
awk '/^[0-9a-f]+-[0-9a-f]+ / { head = $0; code = $2 ~ /x/ } /^VmFlags/ && code { print head, $0 }' /proc/$!/smaps
wait

echo "--- run-javascriptcore-tests"
ulimit -c 0
set +e
JSCTEST_memoryLimit=4294967296 perl Tools/Scripts/run-javascriptcore-tests --no-build --root="$work/bun-webkit" --release --jsc-only \
  --no-testair --no-testb3 --no-testmasm --no-testdfg --no-testapi --no-testwasmdebugger --no-testlibjsctools \
  --no-fail-fast --memory-limited > "$work/log" 2>&1
status=$?
echo "+++ results"
echo "JSTESTS $(grep -ac '^Running ' "$work/log") runs, $(grep -ac '^FAIL' "$work/log") failed, $(grep -ac 'exit code: 132\|SIGILL\|Illegal instruction' "$work/log") lines name SIGILL"
grep -a '^FAIL\|Unexpected exit code\| passed, .* failed' "$work/log" | cut -c1-240 | head -200
tail -20 "$work/log" | cut -c1-240
exit $status
