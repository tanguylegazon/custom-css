#!/usr/bin/env bash
set -euo pipefail

source_commit=${1:?Usage: prepare-release.sh SOURCE_COMMIT ARTIFACT_DIRECTORY}
directory=${2:?Missing verified artifact directory}
tag=${GITHUB_REF_NAME:?Missing version tag}
[[ $# == 2 && "${GITHUB_ACTIONS:-}" == true && "${GITHUB_REF:-}" == "refs/tags/$tag" ]]
[[ "${GITHUB_EVENT_NAME:-}" == push ]]
[[ "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]
[[ "$source_commit" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ && "$(git rev-parse HEAD)" == "$source_commit" ]]

# A stable version must identify the exact reviewed source commit on main,
# never an arbitrary branch or a moved tag.
verify_refs() {
    [[ "$(git ls-remote --exit-code origin refs/heads/main)" == "$source_commit"$'\t'refs/heads/main ]]
    [[ "$(git rev-parse "refs/tags/$tag^{commit}")" == "$source_commit" ]]
    local tag_refs
    tag_refs=$(git ls-remote --exit-code origin "refs/tags/$tag" "refs/tags/$tag^{}")
    if [[ "$tag_refs" != "$source_commit"$'\t'"refs/tags/$tag" ]]; then
        [[ "$tag_refs" == *$'\n'"$source_commit"$'\t'"refs/tags/$tag^{}" ]]
    fi
}

verify_refs
repository=${GITHUB_REPOSITORY:?}
# Require GitHub's valid signature and the ordinary main-push Quality result
# for exactly this commit, never a successful run on a PR or another commit.
gh api --method GET "repos/$repository/commits/$source_commit" |
    jq -e --arg sha "$source_commit" \
        '.sha == $sha and .commit.verification.verified == true and .commit.verification.reason == "valid"' >/dev/null
gh api --method GET "repos/$repository/actions/workflows/quality.yaml/runs" \
    -f event=push -f head_sha="$source_commit" -f status=success -f per_page=100 |
    jq -e --arg sha "$source_commit" \
        'any(.workflow_runs[]; .head_sha == $sha and .head_branch == "main" and .event == "push" and .status == "completed" and .conclusion == "success" and .path == ".github/workflows/quality.yaml")' >/dev/null
verify_refs

# Repository immutable-release settings require administrative rights. Keep
# this release private as a draft until the maintainer verifies that setting.
gh release create "$tag" --repo "${GITHUB_REPOSITORY:?}" --verify-tag --draft \
    --title "$tag" --generate-notes \
    "$directory/dist/custom.min.css" "$directory/dist/LICENSE" \
    "$directory/dist/THIRD-PARTY-LICENSES.md" "$directory/custom-css.tar.gz" "$directory/SHA256SUMS"

# Verify draft-only state and GitHub's SHA-256 digests before handoff.
release_id=$(gh release view "$tag" --repo "$GITHUB_REPOSITORY" --json databaseId --jq '.databaseId')
[[ "$release_id" =~ ^[0-9]+$ ]]
metadata=$(gh api --method GET "repos/$GITHUB_REPOSITORY/releases/$release_id")
jq -e --arg tag "$tag" \
    '.tag_name == $tag and .draft and ([.assets[].name] | sort) == ["LICENSE","SHA256SUMS","THIRD-PARTY-LICENSES.md","custom-css.tar.gz","custom.min.css"]' \
    <<< "$metadata"
for file in "$directory/dist/custom.min.css" "$directory/dist/LICENSE" \
    "$directory/dist/THIRD-PARTY-LICENSES.md" "$directory/custom-css.tar.gz" "$directory/SHA256SUMS"; do
    digest=$(sha256sum "$file")
    jq -e --arg name "$(basename "$file")" --arg digest "sha256:${digest%% *}" \
        'any(.assets[]; .name == $name and .digest == $digest)' <<< "$metadata"
done

# Leave a draft unpublished if the source moved while it was prepared.
verify_refs
