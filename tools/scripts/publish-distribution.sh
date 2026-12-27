#!/usr/bin/env bash
set -euo pipefail

source_commit=${1:?Usage: publish-distribution.sh SOURCE_COMMIT TREE}
tree=${2:?Missing verified tree}
[[ $# == 2 && "${GITHUB_ACTIONS:-}" == true && "${GITHUB_REF:-}" == refs/heads/main ]]
[[ "$source_commit" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ && "$tree" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]]
[[ "$(git rev-parse HEAD)" == "$source_commit" && "$(git cat-file -t "$tree")" == tree ]]

git fetch --no-tags origin \
    +refs/heads/main:refs/remotes/origin/main \
    +refs/heads/dist:refs/remotes/origin/dist
[[ "$(git rev-parse refs/remotes/origin/main)" == "$source_commit" ]]
previous=$(git rev-parse refs/remotes/origin/dist)

if [[ "$(git show -s --format=%T "$previous")" == "$tree" ]]; then
    echo "Distribution is already up to date."
    echo 'published=false' >> "${GITHUB_OUTPUT:?}"
    exit 0
fi

# Retain the current distribution history. The lease detects concurrent writers;
# the new commit must be a direct child, never an orphan or a rewritten history.
next=$(git -c user.name='github-actions[bot]' \
    -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
    commit-tree "$tree" -p "$previous" -m "build: publish distribution for $source_commit")
[[ "$(git rev-parse "$next^")" == "$previous" ]]
[[ "$(git show -s --format=%T "$next")" == "$tree" ]]

remote_main=$(git ls-remote --exit-code origin refs/heads/main)
[[ "$remote_main" == "$source_commit"$'\trefs/heads/main' ]]
git push --force-with-lease="refs/heads/dist:$previous" origin "$next:refs/heads/dist"
[[ "$(git ls-remote --exit-code origin refs/heads/dist)" == "$next"$'\trefs/heads/dist' ]]
echo 'published=true' >> "${GITHUB_OUTPUT:?}"
