#!/usr/bin/env bash
{ # One group closed on the last line: a truncated copy is a syntax error, not a shorter program (DEC-227).
# Standalone release installer for rcstack-beta.
# Template source: adapters/release-install.sh (rendered by adapters/build-release.sh).
#
#   bash install.sh [--dry-run] [--home <dir>] [--rcstack-home <dir>]
#
# Downloads the pinned GitHub Release archive over HTTPS into a private temporary directory,
# verifies its SHA-256 digest before extracting or executing anything from the archive, and
# delegates promotion to the unpacked adapters/install.sh with verified release metadata.
set -euo pipefail

RELEASE_VERSION="__RCSTACK_VERSION__"
RELEASE_TAG="__RCSTACK_TAG__"
RELEASE_COMMIT="__RCSTACK_COMMIT__"
ARCHIVE_NAME="__RCSTACK_ARCHIVE_NAME__"
ARCHIVE_URL="__RCSTACK_ARCHIVE_URL__"
ARCHIVE_SHA256="__RCSTACK_ARCHIVE_SHA256__"

usage() {
  cat <<'USAGE'
Usage: bash install.sh [--sync-shipped-profiles] [--dry-run] [--home <dir>] [--rcstack-home <dir>]

  --sync-shipped-profiles  overwrite machine-local profiles matching shipped filenames (preserve custom profiles)
  --dry-run                print the release download and install plan; write no temp files and make no requests
  --home <dir>             home directory holding the harness skill directories (default: $HOME)
  --rcstack-home <dir>     installed runtime home (default: <home>/.rcstack)
  -h, --help               show this help
USAGE
}

say() { printf '%s\n' "$*"; }
die() {
  printf 'release-install: error: %s\n' "$*" >&2
  exit 1
}

# An empty value or a following option is never a path; the installed CLI applies the same rule (DEC-225).
need_value() {
  case "$2" in
    "" | -h | --*) die "$1 needs a value" ;;
  esac
}

# ---------------------------------------------------------------------------- arguments
DRY_RUN=0
SYNC_SHIPPED_PROFILES=0
HOME_DIR="${HOME:-}"
RC_HOME=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --sync-shipped-profiles) SYNC_SHIPPED_PROFILES=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --home)
      need_value "$1" "${2-}"
      HOME_DIR="$2"
      shift
      ;;
    --home=*)
      need_value --home "${1#*=}"
      HOME_DIR="${1#*=}"
      ;;
    --rcstack-home)
      need_value "$1" "${2-}"
      RC_HOME="$2"
      shift
      ;;
    --rcstack-home=*)
      need_value --rcstack-home "${1#*=}"
      RC_HOME="${1#*=}"
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      die "unknown argument: $1"
      ;;
  esac
  shift
done

# ---------------------------------------------------------------------------- embedded metadata checks
if [[ "$RELEASE_VERSION" == __* ]] || [[ "$RELEASE_COMMIT" == __* ]] || [[ "$ARCHIVE_SHA256" == __* ]]; then
  die "this file is an unrendered release installer template; generate a release installer with adapters/build-release.sh"
fi
[[ "$RELEASE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "invalid embedded release version: $RELEASE_VERSION"
[[ "$RELEASE_TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "invalid embedded release tag: $RELEASE_TAG"
[[ "$RELEASE_COMMIT" =~ ^[0-9a-f]{40}$ ]] || die "invalid embedded release commit SHA: $RELEASE_COMMIT"
[[ "$ARCHIVE_SHA256" =~ ^[0-9a-f]{64}$ ]] || die "invalid embedded archive SHA-256: $ARCHIVE_SHA256"
[[ "$ARCHIVE_NAME" =~ ^rcstack-[0-9]+\.[0-9]+\.[0-9]+\.tar\.gz$ ]] || die "invalid embedded archive name: $ARCHIVE_NAME"
[[ "$ARCHIVE_URL" =~ ^https://[^[:space:]]+$ ]] || die "refusing non-HTTPS or malformed archive URL: $ARCHIVE_URL"

[ -n "$HOME_DIR" ] || die "no home directory: set \$HOME or pass --home <dir>"
case "$HOME_DIR$RC_HOME" in
  *$'\n'*) die "paths must not contain a newline" ;;
esac
display_rc_home="${RC_HOME:-$HOME_DIR/.rcstack}"

# The preview prints exactly the arguments that the real run forwards (DEC-226).
install_args=(--from-release --release-commit "$RELEASE_COMMIT" --home "$HOME_DIR")
if [ "$SYNC_SHIPPED_PROFILES" -eq 1 ]; then
  install_args+=(--sync-shipped-profiles)
fi
if [ -n "$RC_HOME" ]; then
  install_args+=(--rcstack-home "$RC_HOME")
fi

# ---------------------------------------------------------------------------- read-only dry run
if [ "$DRY_RUN" -eq 1 ]; then
  say "rcstack-beta $RELEASE_VERSION standalone release installer"
  say "  release tag:   $RELEASE_TAG"
  say "  commit:        $RELEASE_COMMIT"
  say "  archive URL:   $ARCHIVE_URL"
  say "  expected sha:  $ARCHIVE_SHA256"
  say "  rcstack home:  $display_rc_home"
  say "  harness home:  $HOME_DIR"
  say "  mode:          DRY RUN: nothing will be downloaded, created, changed, or deleted"
  say ""
  say "[dry-run] would download $ARCHIVE_URL over HTTPS into a private temporary directory"
  say "[dry-run] would verify SHA-256 of $ARCHIVE_NAME equals $ARCHIVE_SHA256 before extracting"
  say "[dry-run] would extract rcstack-$RELEASE_VERSION/ and run adapters/install.sh ${install_args[*]}"
  if [ "$SYNC_SHIPPED_PROFILES" -eq 1 ]; then
    say "[dry-run] would overwrite machine-local profiles that share a shipped filename but differ from the release (after a backup); custom profiles are preserved"
  fi
  say "[dry-run] would remove the temporary directory on exit"
  say ""
  say "release-install: dry run complete: no network requests, temporary files, or destination checks were performed; nothing changed"
  exit 0
fi

# ---------------------------------------------------------------------------- preflight (read-only)
[ -d "$HOME_DIR" ] || die "home directory does not exist: $HOME_DIR"
for tool in curl mktemp tar chmod rm mkdir bash tr; do
  command -v "$tool" >/dev/null 2>&1 || die "required command not found: $tool"
done
if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1 && ! command -v node >/dev/null 2>&1; then
  die "required command not found: sha256sum, shasum, or node"
fi

# The file goes in on stdin, so its name cannot change what the tool prints. Fails unless the tool succeeds
# and prints one digest.
sha256_file() {
  local out
  if command -v sha256sum >/dev/null 2>&1; then
    out="$(sha256sum <"$1")" || return 1
  elif command -v shasum >/dev/null 2>&1; then
    out="$(shasum -a 256 <"$1")" || return 1
  else
    out="$(node -e 'console.log(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(0)).digest("hex"))' <"$1")" || return 1
  fi
  [[ "$out" =~ ^([0-9A-Fa-f]{64})([[:space:]]+\*?-)?$ ]] || return 1
  printf '%s\n' "${BASH_REMATCH[1]}"
}

# ---------------------------------------------------------------------------- private temp workspace
WORKDIR=""
cleanup() {
  if [ -n "$WORKDIR" ] && [ -d "$WORKDIR" ]; then
    chmod -R u+w "$WORKDIR" 2>/dev/null || true
    rm -rf "$WORKDIR"
  fi
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

old_umask="$(umask)"
umask 077
WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/rcstack-release.XXXXXX")"
chmod 700 "$WORKDIR"
umask "$old_umask"

archive_path="$WORKDIR/$ARCHIVE_NAME"

# ---------------------------------------------------------------------------- download + verify digest
say "release-install: downloading $ARCHIVE_URL"
curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
  --output "$archive_path" "$ARCHIVE_URL" ||
  die "failed to download $ARCHIVE_URL; nothing was changed"

[ -f "$archive_path" ] || die "downloaded archive is missing; nothing was changed"
actual_sha256="$(sha256_file "$archive_path" | tr '[:upper:]' '[:lower:]')" ||
  die "could not compute SHA-256 of $ARCHIVE_NAME; nothing was changed"
if [ "$actual_sha256" != "$ARCHIVE_SHA256" ]; then
  die "SHA-256 mismatch for $ARCHIVE_NAME (expected $ARCHIVE_SHA256, got ${actual_sha256:-empty}); refusing to extract or install. Nothing was changed"
fi
say "release-install: verified SHA-256 ($actual_sha256)"

# ---------------------------------------------------------------------------- extract + promote
extract_dir="$WORKDIR/src"
mkdir -p "$extract_dir"
tar -xzf "$archive_path" -C "$extract_dir"

unpacked_root="$extract_dir/rcstack-$RELEASE_VERSION"
[ -d "$unpacked_root" ] && [ ! -L "$unpacked_root" ] ||
  die "archive did not extract expected directory rcstack-$RELEASE_VERSION; nothing was changed"
[ -f "$unpacked_root/adapters/install.sh" ] && [ ! -L "$unpacked_root/adapters/install.sh" ] ||
  die "archive is missing adapters/install.sh; nothing was changed"

# From here the promoter decides the outcome: a signal to this process alone must neither delete the
# source under a running promotion nor report a finished one as failed (DEC-228).
trap : HUP INT TERM
bash "$unpacked_root/adapters/install.sh" "${install_args[@]}"
exit
}
