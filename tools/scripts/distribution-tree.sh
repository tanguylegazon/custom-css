#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

directory=${1:?Usage: distribution-tree.sh DIRECTORY}
[[ $# == 1 && -d "$directory" && ! -L "$directory" ]]
directory=$(realpath -- "$directory")
git_dir=$(git rev-parse --absolute-git-dir)
files=(LICENSE THIRD-PARTY-LICENSES.md catalog.css catalog.js custom.min.css index.html navbar-menu.js tooltip.min.css tooltip.min.js)

# A downloaded artifact cannot add files, directories, symlinks or executable bits.
actual=$(find "$directory" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort)
[[ "$actual" == "$(printf '%s\n' "${files[@]}")" ]]
for file in "${files[@]}"; do
    [[ -f "$directory/$file" && ! -L "$directory/$file" && "$(stat -c '%a' "$directory/$file")" == 644 ]]
done

temporary=$(mktemp -d)
trap 'rm -rf -- "$temporary"' EXIT
export GIT_INDEX_FILE="$temporary/index"
git_tree=(git -c core.autocrlf=false -c core.filemode=true --git-dir="$git_dir" --work-tree="$directory" -C "$directory")
"${git_tree[@]}" read-tree --empty
"${git_tree[@]}" add --force -- "${files[@]}"
"${git_tree[@]}" write-tree
