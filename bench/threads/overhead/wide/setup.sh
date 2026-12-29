#!/bin/sh
# Usage: setup.sh <WebKit checkout> <Bun checkout>, both absolute.
set -e
cd "$(dirname "$0")"
npm install --ignore-scripts --no-package-lock
mkdir -p data
cp node_modules/acorn/dist/acorn.js data/code.js
git -C "$1" show HEAD:PerformanceTests/Parser/resources/html5.html | head -c 1500000 > data/a.html
git -C "$1" show HEAD:PerformanceTests/Speedometer/resources/flightjs-example-app/components/bootstrap/css/bootstrap.min.css > data/a.css
cat "$2"/docs/runtime/*.mdx | head -c 500000 > data/doc.md
test -s data/a.html
test -s data/doc.md
