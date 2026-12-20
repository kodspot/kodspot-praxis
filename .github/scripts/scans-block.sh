#!/usr/bin/env bash
# Prints `code=1` when a vulnerability finding must fail this CI run, `code=0` when it is only
# reported (ADR-0031). A flaw published today in something we already ship is not a fault of the
# change being checked, and must not stop an unrelated fix from being released. So the scans fail:
#   - the nightly run, which is how a new flaw is noticed (fix within 7 days);
#   - a pull request that changes what we ship: dependencies, the lockfile, a Dockerfile, or the
#     list of accepted findings.
# Needs the whole history (fetch-depth: 0) and, on a pull request, BASE_REF.
set -euo pipefail
code=0
if [[ "${GITHUB_EVENT_NAME:-}" == schedule ]]; then code=1; fi
if [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]]; then
  git fetch --quiet --no-tags origin "${BASE_REF:?BASE_REF is not set}"
  changed="$(git diff --name-only "origin/$BASE_REF...HEAD")"
  if grep -qE '(^|/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|Dockerfile)$|^\.trivyignore\.yaml$' <<<"$changed"; then
    code=1
  fi
fi
echo "code=$code"
