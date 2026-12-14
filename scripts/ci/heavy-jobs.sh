#!/usr/bin/env bash
# Path filter of the CI workflow (job "changes"; docs/plans/stage-1.md, slice 1.1 "CI changes"): decides
# whether the heavy jobs (end-to-end and container run) must run for this commit.
#
# The base is evidence, not the previous push (review of slice 1.1): the newest completed run of this
# workflow on this branch, from this repository, in which both heavy jobs succeeded. Its commit's tree
# was proven by them. The heavy jobs are skipped only when every file that differs between that tree and
# this commit's tree is documentation. Anything else runs everything: a schedule or manual run, no proven
# run (the previous one was cancelled or failed), an API or fetch error, an empty difference.
#
# Environment (set by the workflow; tests/ci-heavy-jobs.test.ts sets them for a fake API and a local repo):
#   EVENT          github.event_name
#   BRANCH         the branch whose runs count: github.head_ref for a pull request, else github.ref_name
#   TOKEN          a token with actions: read and contents: read
#   GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID
#   API_URL        default ${GITHUB_API_URL}
#   GIT_REMOTE     default ${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}.git
#   WORKFLOW_FILE  default ci.yml
#   PROOF_JOBS     the names of the heavy jobs, one per line (default: the names in ci.yml)
#   MAX_RUNS       how many earlier runs to inspect at most (default 30)
# Output: "heavy=<true|false>" and "base=<sha or empty>" appended to $GITHUB_OUTPUT when it is set, and
# a line "heavy jobs: <true|false> (<reason>)" on stdout. Needs bash, curl, jq and git. Always exits 0:
# a failure to decide is a decision to run everything.
set -uo pipefail

API_URL="${API_URL:-${GITHUB_API_URL:-https://api.github.com}}"
GIT_REMOTE="${GIT_REMOTE:-${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY}.git}"
WORKFLOW_FILE="${WORKFLOW_FILE:-ci.yml}"
MAX_RUNS="${MAX_RUNS:-30}"
PROOF_JOBS="${PROOF_JOBS:-end-to-end (Playwright, Chromium)
container run (compose smoke)}"

heavy=true
base=""
reason=""

decide() {
  echo "heavy jobs: $heavy ($reason)"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "heavy=$heavy" >> "$GITHUB_OUTPUT"
    echo "base=$base" >> "$GITHUB_OUTPUT"
  fi
  exit 0
}

case "${EVENT:-}" in
  push | pull_request) ;;
  *)
    reason="a ${EVENT:-unknown} event runs every job"
    decide
    ;;
esac
if [ -z "${BRANCH:-}" ]; then
  reason="no branch to look up earlier runs for"
  decide
fi
for tool in curl jq git; do
  if ! command -v "$tool" > /dev/null; then
    reason="$tool is not installed"
    decide
  fi
done

# Only the raw token is masked by the runner; mask its encoded form too (SC-F13).
basic="$(printf 'x-access-token:%s' "${TOKEN:-}" | base64 -w0)"
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$basic"; fi

api() {
  curl -fsS --max-time 20 --retry 2 \
    -H "Authorization: Bearer ${TOKEN:-}" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "$API_URL$1"
}

branch_q="$(jq -rn --arg b "$BRANCH" '$b | @uri')"
if ! runs="$(api "/repos/$GITHUB_REPOSITORY/actions/workflows/$WORKFLOW_FILE/runs?branch=$branch_q&status=completed&per_page=100")"; then
  reason="the earlier runs of $WORKFLOW_FILE could not be read"
  decide
fi
# Newest first; never this run; only runs of this repository's own commits (not a fork's workflow).
# Here-strings rather than pipes throughout: with pipefail, a reader that stops early must not turn into
# a failed pipeline, and a failed pipeline must never read as "only documentation".
if ! candidates="$(jq -r --arg self "${GITHUB_RUN_ID:-}" --arg repo "$GITHUB_REPOSITORY" \
  '.workflow_runs // [] | sort_by(.created_at) | reverse | .[]
   | select((.id | tostring) != $self and (.head_repository.full_name // "") == $repo)
   | "\(.id) \(.head_sha)"' <<< "$runs")"; then
  reason="the list of earlier runs was not understood"
  decide
fi
proof_json="$(jq -R . <<< "$PROOF_JOBS" | jq -s 'map(select(length > 0))')"

checked=0
while read -r run_id run_sha; do
  [ -n "${run_id:-}" ] || continue
  checked=$((checked + 1))
  if [ "$checked" -gt "$MAX_RUNS" ]; then break; fi
  if ! jobs="$(api "/repos/$GITHUB_REPOSITORY/actions/runs/$run_id/jobs?filter=latest&per_page=100")"; then
    reason="the jobs of run $run_id could not be read"
    decide
  fi
  # Every heavy job is present in that run and succeeded (skipped, cancelled or failed is no proof).
  proven="$(jq --argjson need "$proof_json" \
    '[.jobs // [] | .[] | select(.conclusion == "success") | .name] as $ok
     | ($need | length > 0) and all($need[]; . as $n | $ok | index($n) != null)' <<< "$jobs")"
  if [ "$proven" = "true" ]; then
    base="$run_sha"
    break
  fi
done <<< "$candidates"

if [ -z "$base" ]; then
  reason="no earlier run on $BRANCH in which both heavy jobs succeeded"
  decide
fi
if [ "$base" = "${GITHUB_SHA:-}" ]; then
  reason="this commit was proven by run $run_id; running again on request"
  base=""
  decide
fi

workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT
git init -q "$workdir"
git -C "$workdir" remote add origin "$GIT_REMOTE"
if ! git -C "$workdir" -c http.extraheader="AUTHORIZATION: basic $basic" fetch -q --depth=1 origin "$base" "$GITHUB_SHA"; then
  reason="the proven commit $base (run $run_id) could not be fetched"
  base=""
  decide
fi
if ! changed="$(git -C "$workdir" diff --name-only "$base" "$GITHUB_SHA")"; then
  reason="the trees of $base and $GITHUB_SHA could not be compared"
  decide
fi
printf 'changed since %s (proven by run %s):\n%s\n' "$base" "$run_id" "$changed"
if [ -z "$changed" ]; then
  reason="no file differs from $base (run $run_id); running everything"
elif ! grep -qvE '^(docs/|\.claude/|[^/]+\.md$)' <<< "$changed"; then
  heavy=false
  reason="only documentation changed since $base, proven by run $run_id"
else
  reason="more than documentation changed since $base, proven by run $run_id"
fi
decide
