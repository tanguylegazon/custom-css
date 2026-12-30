#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

mode=${1:?Usage: release-artifact.sh build DIRECTORY | verify DIRECTORY TREE MANIFEST_SHA256}
directory=${2:?Missing artifact directory}
[[ -d "$directory" && ! -L "$directory" ]]
script_dir=$(dirname "$(realpath -- "$0")")
directory=$(realpath -- "$directory")
distribution="$directory/dist"

manifest() {
    local file digest
    for file in custom.min.css navbar-menu.js LICENSE THIRD-PARTY-LICENSES.md; do
        digest=$(sha256sum "$distribution/$file")
        printf '%s  %s\n' "${digest%% *}" "$file"
    done
    digest=$(sha256sum "$directory/custom-css.tar.gz")
    printf '%s  custom-css.tar.gz\n' "${digest%% *}"
}

bundle() {
    tar --format=ustar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
        -C "$distribution" -cf - \
        LICENSE THIRD-PARTY-LICENSES.md catalog.css catalog.js custom.min.css index.html navbar-menu.js tooltip.min.css tooltip.min.js \
        | gzip -n
}

inventory() {
    find "$directory" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort
}

tree=$(bash "$script_dir/distribution-tree.sh" "$distribution")

case "$mode" in
    build)
        [[ $# == 2 && "$(inventory)" == dist ]]
        # Deterministic bundle containing exactly the distribution files.
        bundle > "$directory/custom-css.tar.gz"
        manifest > "$directory/SHA256SUMS"
        digest=$(sha256sum "$directory/SHA256SUMS")
        printf 'tree=%s\nmanifest=%s\n' "$tree" "${digest%% *}"
        ;;
    verify)
        [[ $# == 4 && "$3" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ && "$4" =~ ^[0-9a-f]{64}$ ]]
        [[ "$(inventory)" == "$(printf '%s\n' SHA256SUMS custom-css.tar.gz dist)" ]]
        for file in SHA256SUMS custom-css.tar.gz; do
            [[ -f "$directory/$file" && ! -L "$directory/$file" && "$(stat -c '%a' "$directory/$file")" == 644 ]]
        done
        [[ "$tree" == "$3" ]]
        digest=$(sha256sum "$directory/SHA256SUMS")
        [[ "${digest%% *}" == "$4" ]]
        manifest | cmp - "$directory/SHA256SUMS"
        bundle | cmp - "$directory/custom-css.tar.gz"
        ;;
    *)
        exit 2
        ;;
esac
