#!/bin/sh
set -e
version=0.20.0
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) build=darwin_arm64 sum=0962c515acd9fb6937a658e9d8505200f72a6a0c6a2d334c0290b8002377dfb7 ;;
  Darwin-x86_64) build=darwin_amd64 sum=21f0070ef2bc6f3da2e33c070628e3e026e5237ba5fcddb1f9e0e8cabdd809d5 ;;
  Linux-aarch64) build=linux_arm64 sum=1188daded239bccb5952a01d2ad33e77a0d3dc34f9d9fc1e7fdda618d44938ef ;;
  Linux-x86_64) build=linux_amd64 sum=0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7 ;;
  *) echo "restic $version has no build for $(uname -sm)." >&2; exit 1 ;;
esac
program="$1/restic"
if [ -x "$program" ] && "$program" version | grep -q "^restic $version "; then exit 0; fi
mkdir -p "$1"
part=$(mktemp "$1/restic.XXXXXX")
trap 'rm -f "$part" "$part.bz2"' EXIT
curl -fsSL "https://github.com/restic/restic/releases/download/v$version/restic_${version}_$build.bz2" -o "$part.bz2"
echo "$sum  $part.bz2" | shasum -a 256 -c - > /dev/null
bunzip2 -c "$part.bz2" > "$part"
chmod 755 "$part"
mv "$part" "$program"
