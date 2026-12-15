#!/usr/bin/env bash

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

REGISTRY="${REGISTRY:-${CI_REGISTRY_IMAGE:-}}"
REGISTRY_HOST="${REGISTRY_HOST:-${REGISTRY%%/*}}"
IMAGE_TAG="${IMAGE_TAG:-${CI_COMMIT_SHORT_SHA:-$(git -C "${REPO_ROOT}" rev-parse --short HEAD)}}"
PLATFORMS="${PLATFORMS:-linux/amd64,linux/arm64}"
SOURCE_URL="${SOURCE_URL:-${CI_PROJECT_URL:-https://github.com/justinParton/budget-support}}"
BUILDER_NAME="${BUILDER_NAME:-budget-support-registry}"
DRY_RUN="${DRY_RUN:-0}"
PUBLISH_LATEST="${PUBLISH_LATEST:-auto}"

log() {
  printf '\n==> %s\n' "$*"
}

run() {
  printf '    '
  printf '%q ' "$@"
  printf '\n'
  if [[ "${DRY_RUN}" != "1" ]]; then
    "$@"
  fi
}

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    printf 'Required command not found: %s\n' "$1" >&2
    exit 1
  fi
}

require_command docker
require_command git
require_command node

if [[ -z "${REGISTRY}" || "${REGISTRY}" != */* ]]; then
  printf 'Set REGISTRY to the container registry project path (GitLab CI supplies CI_REGISTRY_IMAGE automatically).\n' >&2
  exit 1
fi

APP_VERSION="$(node -p 'require(process.argv[1]).version' "${REPO_ROOT}/package.json")"
WORKTREE_STATUS="$(git -C "${REPO_ROOT}" status --porcelain)"
if [[ -n "${WORKTREE_STATUS}" && "${ALLOW_DIRTY:-0}" != "1" ]]; then
  cat >&2 <<'EOF'
The working tree has uncommitted changes. Commit them before publishing so the
Git SHA image tag identifies the image contents. Set ALLOW_DIRTY=1 to override.
EOF
  exit 1
fi

TAGS=("${IMAGE_TAG}")
GIT_VERSION_TAG="v${APP_VERSION}"
# Docker tags use an underscore in place of the SemVer build metadata separator.
VERSION_IMAGE_TAG="${GIT_VERSION_TAG/+/_}"
if [[ -z "${WORKTREE_STATUS}" && "${IMAGE_TAG}" != "${VERSION_IMAGE_TAG}" &&
      "$(git -C "${REPO_ROOT}" tag --list --points-at HEAD "${GIT_VERSION_TAG}")" == "${GIT_VERSION_TAG}" ]]; then
  TAGS+=("${VERSION_IMAGE_TAG}")
fi
CURRENT_BRANCH="${CI_COMMIT_BRANCH-$(git -C "${REPO_ROOT}" branch --show-current)}"
DEFAULT_BRANCH="${CI_DEFAULT_BRANCH:-main}"
if [[ "${PUBLISH_LATEST}" == "1" ||
      ("${PUBLISH_LATEST}" == "auto" && "${CURRENT_BRANCH}" == "${DEFAULT_BRANCH}" && -z "${CI_COMMIT_TAG:-}") ]]; then
  if [[ "${IMAGE_TAG}" != "latest" ]]; then
    TAGS+=(latest)
  fi
elif [[ "${PUBLISH_LATEST}" != "0" && "${PUBLISH_LATEST}" != "auto" ]]; then
  printf 'PUBLISH_LATEST must be auto, 0, or 1.\n' >&2
  exit 1
fi

if [[ "${DRY_RUN}" != "0" && "${DRY_RUN}" != "1" ]]; then
  printf 'DRY_RUN must be 0 or 1.\n' >&2
  exit 1
fi

APP_TAG_ARGS=()
for tag in "${TAGS[@]}"; do
  APP_TAG_ARGS+=(--tag "${REGISTRY}/app:${tag}")
done

if [[ "${DRY_RUN}" != "1" ]]; then
  docker info >/dev/null
  docker buildx version >/dev/null
  if ! docker buildx inspect "${BUILDER_NAME}" >/dev/null 2>&1; then
    log "Creating multi-platform Buildx builder (${BUILDER_NAME})"
    docker buildx create \
      --name "${BUILDER_NAME}" \
      --driver docker-container \
      --use >/dev/null
  else
    docker buildx use "${BUILDER_NAME}"
  fi
  docker buildx inspect "${BUILDER_NAME}" --bootstrap >/dev/null
fi

# Explicit credentials remain available for local publishing; CI supplies its
# own short-lived registry credentials automatically.
GITLAB_USERNAME="${GITLAB_USERNAME:-${CI_REGISTRY_USER:-}}"
GITLAB_TOKEN="${GITLAB_TOKEN:-${CI_REGISTRY_PASSWORD:-}}"
if [[ -n "${GITLAB_TOKEN}" ]]; then
  if [[ -z "${GITLAB_USERNAME:-}" ]]; then
    printf 'GITLAB_USERNAME (or CI_REGISTRY_USER) is required when a registry token is set.\n' >&2
    exit 1
  fi
  log "Authenticating with ${REGISTRY_HOST}"
  if [[ "${DRY_RUN}" == "1" ]]; then
    printf '    docker login %q --username %q --password-stdin\n' \
      "${REGISTRY_HOST}" "${GITLAB_USERNAME}"
  else
    printf '%s' "${GITLAB_TOKEN}" | docker login "${REGISTRY_HOST}" \
      --username "${GITLAB_USERNAME}" \
      --password-stdin
  fi
fi

COMMON_ARGS=(
  --platform "${PLATFORMS}"
  --pull
  --push
  --label "org.opencontainers.image.revision=$(git -C "${REPO_ROOT}" rev-parse HEAD)"
  --label "org.opencontainers.image.source=${SOURCE_URL}"
  --label "org.opencontainers.image.version=${APP_VERSION}"
)

log "Publishing BudgetOS application image (${TAGS[*]})"
run docker buildx build \
  "${COMMON_ARGS[@]}" \
  --file "${REPO_ROOT}/Dockerfile" \
  --target runtime \
  "${APP_TAG_ARGS[@]}" \
  "${REPO_ROOT}"

log "Verifying published manifests"
for tag in "${TAGS[@]}"; do
  run docker buildx imagetools inspect "${REGISTRY}/app:${tag}"
done

log "Published tags ${TAGS[*]} to ${REGISTRY}"
