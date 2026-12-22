#!/bin/bash
# Run the memory test subset serially, with extra cleanup guard.
set -euo pipefail

cd "$(dirname "$0")/.."

echo "=== clean stale test db files ==="
find . -path '*/memory_test*.db' -print -delete || true

echo "=== run memory tests (serial) ==="
export PATH="/c/Users/kashi/.cargo/bin:$PATH"
export RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc

cargo test --manifest-path src-tauri/Cargo.toml --lib -- --test-threads=1 memory::tests
