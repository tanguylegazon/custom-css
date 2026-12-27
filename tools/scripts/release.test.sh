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

git init --bare -q "$scratch/origin.git"
git init -q -b main "$scratch/work"
cd "$scratch/work"
git remote add origin "$scratch/origin.git"
git commit --allow-empty -qm 'fixture source'
source=$(git rev-parse HEAD)
other=$(git commit-tree HEAD^{tree} -p "$source" -m 'other source')
git tag v1.2.3 "$source"
git push -q origin main refs/tags/v1.2.3 "$other:refs/heads/other"

mkdir -p "$scratch/artifact/dist" "$scratch/bin"
for file in LICENSE THIRD-PARTY-LICENSES.md catalog.css catalog.js custom.min.css index.html tooltip.min.css tooltip.min.js; do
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

export FIXTURE_DIR="$scratch" FIXTURE_SOURCE="$source"
export GITHUB_ACTIONS=true GITHUB_REF=refs/tags/v1.2.3 GITHUB_REF_NAME=v1.2.3
export GITHUB_EVENT_NAME=push GITHUB_REPOSITORY=fixture/repository
export PATH="$scratch/bin:$PATH"

# Local API fixture: no GitHub credentials or network requests.
cat > "$scratch/bin/gh" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
case "$*" in
    "api --method GET repos/fixture/repository/commits/"*)
        cat "$FIXTURE_DIR/commit.json" ;;
    "api --method GET repos/fixture/repository/actions/workflows/quality.yaml/runs "*)
        cat "$FIXTURE_DIR/quality.json" ;;
    "release create v1.2.3 --repo fixture/repository --verify-tag --draft "*)
        touch "$FIXTURE_DIR/draft-created" ;;
    "release view v1.2.3 --repo fixture/repository --json databaseId --jq .databaseId")
        echo 1 ;;
    "api --method GET repos/fixture/repository/releases/1")
        cat "$FIXTURE_DIR/release.json" ;;
    *) echo "Unexpected fixture command: $*" >&2; exit 1 ;;
esac
MOCK
chmod +x "$scratch/bin/gh"

assets=()
for file in "$scratch/artifact/dist/"{LICENSE,THIRD-PARTY-LICENSES.md,custom.min.css} "$scratch/artifact/"{custom-css.tar.gz,SHA256SUMS}; do
    digest=$(sha256sum "$file")
    assets+=("$(jq -nc --arg name "$(basename "$file")" --arg digest "sha256:${digest%% *}" '{name:$name,digest:$digest}')")
done
printf '%s\n' "${assets[@]}" | jq -s '{tag_name:"v1.2.3",draft:true,assets:.}' > "$scratch/release.json"

set_valid_api() {
    jq -nc --arg sha "$source" '{sha:$sha,commit:{verification:{verified:true,reason:"valid"}}}' > "$scratch/commit.json"
    jq -nc --arg sha "$source" '{workflow_runs:[{head_sha:$sha,head_branch:"main",event:"push",status:"completed",conclusion:"success",path:".github/workflows/quality.yaml"}]}' > "$scratch/quality.json"
}

reject() {
    local description="$1"
    rm -f "$scratch/draft-created"
    if bash "$scripts/prepare-release.sh" "$source" "$scratch/artifact" > "$scratch/last.log" 2>&1; then
        echo "Unexpected release admission: $description" >&2
        exit 1
    fi
    [[ ! -e "$scratch/draft-created" ]]
    echo "PASS: $description rejected before draft creation"
}

set_valid_api
bash "$scripts/prepare-release.sh" "$source" "$scratch/artifact" > /dev/null
[[ -f "$scratch/draft-created" ]]
echo 'PASS: exact signed source and main Quality permit a draft only'

set_valid_api
jq '.commit.verification.verified=false' "$scratch/commit.json" > "$scratch/next"
mv "$scratch/next" "$scratch/commit.json"
reject 'unsigned source'
set_valid_api
jq '.commit.verification.reason="unknown_key"' "$scratch/commit.json" > "$scratch/next"
mv "$scratch/next" "$scratch/commit.json"
reject 'invalid signature reason'

for failure in 'head_sha="0000000000000000000000000000000000000000"' 'head_branch="other"' 'event="pull_request"' 'status="in_progress"' 'conclusion="failure"' 'path=".github/workflows/other.yaml"'; do
    set_valid_api
    jq ".workflow_runs[0].$failure" "$scratch/quality.json" > "$scratch/next"
    mv "$scratch/next" "$scratch/quality.json"
    reject "wrong Quality $failure"
done
set_valid_api
printf '{"workflow_runs":[]}\n' > "$scratch/quality.json"
reject 'missing Quality result'

set_valid_api
git --git-dir="$scratch/origin.git" update-ref refs/heads/main "$other" "$source"
reject 'stale main'
git --git-dir="$scratch/origin.git" update-ref refs/heads/main "$source" "$other"
git --git-dir="$scratch/origin.git" update-ref refs/tags/v1.2.3 "$other" "$source"
reject 'moved tag'
echo 'All release fixtures passed'
