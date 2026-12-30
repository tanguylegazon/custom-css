#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
umask 022

scripts=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=fixture GIT_AUTHOR_EMAIL=fixture@example.invalid
export GIT_COMMITTER_NAME=fixture GIT_COMMITTER_EMAIL=fixture@example.invalid

git init -q -b main "$scratch/work"
cd "$scratch/work"
git commit --allow-empty -qm 'fixture source'

mkdir -p "$scratch/artifact/dist"
for file in LICENSE THIRD-PARTY-LICENSES.md catalog.css catalog.js custom.min.css index.html navbar-menu.js tooltip.min.css tooltip.min.js; do
    printf '%s\n' "$file" > "$scratch/artifact/dist/$file"
done
metadata=$(bash "$scripts/release-artifact.sh" build "$scratch/artifact")
tree=$(sed -n 's/^tree=//p' <<< "$metadata")
manifest=$(sed -n 's/^manifest=//p' <<< "$metadata")
bash "$scripts/release-artifact.sh" verify "$scratch/artifact" "$tree" "$manifest"
echo 'PASS: reproducible archive verified'

# A self-consistent manifest must not legitimize an altered archive.
cp "$scratch/artifact/custom-css.tar.gz" "$scratch/original.tar.gz"
cp "$scratch/artifact/SHA256SUMS" "$scratch/original.sha256"
printf x >> "$scratch/artifact/custom-css.tar.gz"
digest=$(sha256sum "$scratch/artifact/custom-css.tar.gz")
sed -i "s/^[0-9a-f]*  custom-css.tar.gz$/${digest%% *}  custom-css.tar.gz/" "$scratch/artifact/SHA256SUMS"
forged=$(sha256sum "$scratch/artifact/SHA256SUMS")
if bash "$scripts/release-artifact.sh" verify "$scratch/artifact" "$tree" "${forged%% *}" > /dev/null 2>&1; then
    echo 'Unexpected acceptance of a nonreproducible archive' >&2
    exit 1
fi
mv "$scratch/original.tar.gz" "$scratch/artifact/custom-css.tar.gz"
mv "$scratch/original.sha256" "$scratch/artifact/SHA256SUMS"
echo 'PASS: nonreproducible archive rejected despite matching manifest'

echo 'All archive fixtures passed'
