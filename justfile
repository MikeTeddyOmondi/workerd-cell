# Durable Objects on a Locci Spark "Workerd (previously celld)" cell: a seat-booking API (Hono),
# a Svelte page with a live seat map over WebSockets, and a counter.
# Settings (bucket, endpoint, keys, cell URL) live in deploy.env, never in .env:
# `celld dev` would load .env as Worker variables.
set dotenv-filename := "deploy.env"
set dotenv-load

celld_version := "0.6.3"
esbuild_version := "0.28.2"
target := if os() == "macos" { "aarch64-apple-darwin" } else { arch() + "-unknown-linux-gnu" }
esbuild_pkg := if os() == "macos" { "darwin-arm64" } else if arch() == "x86_64" { "linux-x64" } else { "linux-arm64" }
export CELLD_ESBUILD := justfile_directory() / "bin/esbuild"

default:
    @just --list

# Install packages, and download celld (Locci's archived copy) and esbuild into bin/
setup:
    bun install
    mkdir -p bin
    curl -fsSL https://s3.locci.cloud/locci-cloud/celld/releases/v{{celld_version}}/celld-{{target}}.gz | gunzip > bin/celld
    curl -fsSL https://registry.npmjs.org/@esbuild/{{esbuild_pkg}}/-/{{esbuild_pkg}}-{{esbuild_version}}.tgz | tar -xzO package/bin/esbuild > bin/esbuild
    chmod +x bin/celld bin/esbuild
    bin/celld --version

# Build the Svelte page into dist/
build:
    bunx vite build --logLevel warn

# Run locally with persistent state in .celld/ (http://127.0.0.1:9876)
dev: build
    bin/celld dev .

# Upload the app to the cell's bucket; the cell serves it without a restart
deploy: build
    bin/celld deploy . --bucket "$CELLD_BUCKET" --endpoint "$S3_ENDPOINT"

# 500 people try to hold a seat at once on a fresh 100-seat event: exactly 100 get one
stress event="stress" url=env("CELL_URL", ""):
    curl -sS --fail-with-body -o /dev/null -X POST "{{url}}/api/events/{{event}}/reset"
    seq 500 | xargs -P 100 -I{} curl -s -o /dev/null -w '%{http_code}\n' -X POST "{{url}}/api/events/{{event}}/hold" -d '{"name":"bot-{}"}' | sort | uniq -c | sed -e 's/ 200$/ held a seat (200)/' -e 's/ 409$/ sold out (409)/'
    @echo "Watch it: {{url}}/?event={{event}} (holds expire after 60 s)"

# Empty an event's seats
reset event="launch":
    curl -sS --fail-with-body -o /dev/null -X POST "$CELL_URL/api/events/{{event}}/reset"

# Bump a counter on the cell (default name: demo)
bump name="demo":
    curl -sS --fail-with-body -X POST "$CELL_URL/counters/{{name}}"; echo

# Read a counter on the cell
get name="demo":
    curl -sS --fail-with-body "$CELL_URL/counters/{{name}}"; echo

# Cell state and recent logs (Spark CLI)
status:
    spark status workerd-cell
    spark logs workerd-cell | tail -20
