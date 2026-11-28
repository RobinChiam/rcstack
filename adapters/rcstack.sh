#!/usr/bin/env bash
# adapters/rcstack.sh — installed `rcstack` CLI and GitHub Release updater.
#
#   rcstack update [--check] [--dry-run] [--force] [--repo <owner/repo>] [--home <dir>] [--rcstack-home <dir>]
#   rcstack version
#
# Checks the latest GitHub Release over HTTPS, downloads its pinned release installer into a
# private temporary directory, and promotes the verified release with --sync-shipped-profiles so
# shipped files (such as profiles/rcstack-main.yaml) are refreshed while custom profiles stay intact.
set -euo pipefail

DEFAULT_GITHUB_REPO="RobinChiam/rcstack"

usage() {
  cat <<'USAGE'
Usage:
  rcstack update [options]   check for or install the latest GitHub Release
  rcstack version            print the installed rcstack version
  rcstack --help             show this help

Update options:
  --check                    check GitHub Releases for a newer version; make no changes
  --dry-run                  print the update plan; download and change nothing
  --force                    install the latest release even if already on that version
  --repo <owner/repo>        GitHub repository (default: RobinChiam/rcstack)
  --home <dir>               home directory holding harness skill directories (default: $HOME)
  --rcstack-home <dir>       installed runtime home (default: <home>/.rcstack)
  --release-json <file>      read release metadata from a local JSON file instead of GitHub API
  -h, --help                 show this help
USAGE
}

say() { printf '%s\n' "$*"; }
die() {
  printf 'rcstack: error: %s\n' "$*" >&2
  exit 1
}

read_installed_meta() {
  local meta_file="$1"
  if [ ! -f "$meta_file" ]; then
    printf 'none\t\t\n'
    return 0
  fi
  node - "$meta_file" <<'NODE'
const fs = require('node:fs');
try {
  const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const version = typeof data.version === 'string' ? data.version : 'unknown';
  const commit = typeof data.commit_sha === 'string' ? data.commit_sha : '';
  const source = typeof data.source === 'string' ? data.source : '';
  process.stdout.write(`${version}\t${commit}\t${source}\n`);
} catch {
  process.stdout.write('unknown\t\t\n');
}
NODE
}

parse_release_json() {
  local json_file="$1"
  local github_repo="$2"
  node - "$json_file" "$github_repo" <<'NODE'
const fs = require('node:fs');
const [jsonFile, repo] = process.argv.slice(2);
let data;
try {
  data = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
} catch (err) {
  console.error(`failed to parse GitHub release JSON: ${err.message}`);
  process.exit(1);
}
const tag = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
if (!/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(tag)) {
  console.error(`latest release has invalid or missing tag_name: ${tag || '(empty)'}`);
  process.exit(1);
}
const version = tag.slice(1);
const assets = Array.isArray(data.assets) ? data.assets : [];
const installer = assets.find((a) => a && a.name === 'install.sh' && typeof a.browser_download_url === 'string');
if (!installer) {
  console.error(`release ${tag} is missing required install.sh asset`);
  process.exit(1);
}
const expectedUrl = `https://github.com/${repo}/releases/download/${tag}/install.sh`;
const url = installer.browser_download_url.trim();
if (url !== expectedUrl) {
  console.error(`refusing unexpected installer asset URL: ${url} (expected ${expectedUrl})`);
  process.exit(1);
}
process.stdout.write(`${version}\t${tag}\t${url}\n`);
NODE
}

compare_semver() {
  node - "$1" "$2" <<'NODE'
const [installed, latest] = process.argv.slice(2);
const parse = (v) => (/^[0-9]+\.[0-9]+\.[0-9]+$/.test(v) ? v.split('.').map(Number) : null);
const a = parse(installed);
const b = parse(latest);
if (!b) {
  console.error(`invalid latest version: ${latest}`);
  process.exit(1);
}
if (!a) {
  process.stdout.write('update_available\n');
  process.exit(0);
}
for (let i = 0; i < 3; i += 1) {
  if (b[i] > a[i]) {
    process.stdout.write('update_available\n');
    process.exit(0);
  }
  if (b[i] < a[i]) {
    process.stdout.write('ahead\n');
    process.exit(0);
  }
}
process.stdout.write('up_to_date\n');
NODE
}

cmd_version() {
  local home_dir="${HOME:-}" rc_home=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --home)
        [ "$#" -ge 2 ] || die "--home needs a directory"
        home_dir="$2"
        shift
        ;;
      --home=*) home_dir="${1#*=}" ;;
      --rcstack-home)
        [ "$#" -ge 2 ] || die "--rcstack-home needs a directory"
        rc_home="$2"
        shift
        ;;
      --rcstack-home=*) rc_home="${1#*=}" ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die "unknown argument: $1" ;;
    esac
    shift
  done
  [ -n "$rc_home" ] || rc_home="${home_dir}/.rcstack"
  local installed_ver installed_commit installed_source
  IFS=$'\t' read -r installed_ver installed_commit installed_source < <(read_installed_meta "$rc_home/install-meta.json")
  if [ "$installed_ver" = "none" ]; then
    say "rcstack: not installed at $rc_home"
  else
    say "rcstack $installed_ver (${installed_source:-unknown}, commit ${installed_commit:-unknown})"
  fi
}

cmd_update() {
  local check_only=0 dry_run=0 force=0
  local github_repo="$DEFAULT_GITHUB_REPO"
  local home_dir="${HOME:-}"
  local rc_home=""
  local release_json=""

  while [ "$#" -gt 0 ]; do
    case "$1" in
      --check) check_only=1 ;;
      --dry-run) dry_run=1 ;;
      --force) force=1 ;;
      --repo)
        [ "$#" -ge 2 ] || die "--repo needs <owner/repo>"
        github_repo="$2"
        shift
        ;;
      --repo=*) github_repo="${1#*=}" ;;
      --home)
        [ "$#" -ge 2 ] || die "--home needs a directory"
        home_dir="$2"
        shift
        ;;
      --home=*) home_dir="${1#*=}" ;;
      --rcstack-home)
        [ "$#" -ge 2 ] || die "--rcstack-home needs a directory"
        rc_home="$2"
        shift
        ;;
      --rcstack-home=*) rc_home="${1#*=}" ;;
      --release-json)
        [ "$#" -ge 2 ] || die "--release-json needs a file path"
        release_json="$2"
        shift
        ;;
      --release-json=*) release_json="${1#*=}" ;;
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

  [[ "$github_repo" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || die "--repo must match owner/repo (got: $github_repo)"
  [ -n "$home_dir" ] || die "no home directory: set \$HOME or pass --home <dir>"
  case "$home_dir$rc_home$release_json" in
    *$'\n'*) die "paths must not contain a newline" ;;
  esac
  [ -n "$rc_home" ] || rc_home="$home_dir/.rcstack"

  for tool in node mktemp chmod rm bash; do
    command -v "$tool" >/dev/null 2>&1 || die "required command not found: $tool"
  done
  if [ -z "$release_json" ] || { [ "$check_only" -eq 0 ] && [ "$dry_run" -eq 0 ]; }; then
    command -v curl >/dev/null 2>&1 || die "required command not found: curl"
  fi
  if [ -n "$release_json" ] && [ ! -f "$release_json" ]; then
    die "release JSON file does not exist: $release_json"
  fi

  local installed_ver installed_commit installed_source
  IFS=$'\t' read -r installed_ver installed_commit installed_source < <(read_installed_meta "$rc_home/install-meta.json")

  WORKDIR=""
  cleanup() {
    if [ -n "$WORKDIR" ] && [ -d "$WORKDIR" ]; then
      chmod -R u+w "$WORKDIR" 2>/dev/null || true
      rm -rf "$WORKDIR"
    fi
  }
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  local json_source="$release_json"
  local api_url="https://api.github.com/repos/${github_repo}/releases/latest"
  if [ -z "$json_source" ]; then
    local old_umask
    old_umask="$(umask)"
    umask 077
    WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/rcstack-update.XXXXXX")"
    chmod 700 "$WORKDIR"
    umask "$old_umask"
    json_source="$WORKDIR/release.json"
    curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
      -H 'Accept: application/vnd.github+json' \
      -H 'User-Agent: rcstack-updater' \
      --output "$json_source" "$api_url" ||
      die "failed to query latest release from $api_url"
  fi

  local latest_ver latest_tag installer_url
  IFS=$'\t' read -r latest_ver latest_tag installer_url < <(parse_release_json "$json_source" "$github_repo")

  local status
  status="$(compare_semver "$installed_ver" "$latest_ver")"

  if [ "$check_only" -eq 1 ]; then
    say "rcstack update --check"
    say "  repository:    $github_repo"
    say "  installed:     $installed_ver"
    say "  latest:        $latest_ver ($latest_tag)"
    case "$status" in
      update_available)
        say "  status:        update available ($installed_ver -> $latest_ver)"
        say "  next:          run 'rcstack update' to install $latest_tag"
        ;;
      up_to_date)
        say "  status:        up to date ($installed_ver)"
        ;;
      ahead)
        say "  status:        installed version ($installed_ver) is ahead of latest release ($latest_ver)"
        ;;
    esac
    return 0
  fi

  if [ "$status" != "update_available" ] && [ "$force" -eq 0 ]; then
    if [ "$status" = "ahead" ]; then
      say "rcstack update: installed version ($installed_ver) is ahead of latest release ($latest_ver); pass --force to reinstall $latest_tag"
    else
      say "rcstack update: already up to date ($installed_ver)"
    fi
    return 0
  fi

  if [ "$dry_run" -eq 1 ]; then
    say "rcstack update (DRY RUN)"
    say "  repository:    $github_repo"
    say "  installed:     $installed_ver"
    say "  target:        $latest_ver ($latest_tag)"
    say "  installer URL: $installer_url"
    say "  rcstack home:  $rc_home"
    say "  harness home:  $home_dir"
    say ""
    say "[dry-run] would download $installer_url over HTTPS into a private temporary directory"
    say "[dry-run] would run install.sh --sync-shipped-profiles --home $home_dir --rcstack-home $rc_home"
    say "[dry-run] would overwrite shipped profiles (e.g. rcstack-main.yaml) with the release version and preserve custom profiles"
    say ""
    say "rcstack update: dry run complete; nothing changed"
    return 0
  fi

  [ -d "$home_dir" ] || die "home directory does not exist: $home_dir"

  if [ -z "$WORKDIR" ]; then
    local old_umask
    old_umask="$(umask)"
    umask 077
    WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/rcstack-update.XXXXXX")"
    chmod 700 "$WORKDIR"
    umask "$old_umask"
  fi

  local installer_path="$WORKDIR/install.sh"
  say "rcstack update: downloading $latest_tag installer from $installer_url"
  curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
    --output "$installer_path" "$installer_url" ||
    die "failed to download release installer from $installer_url; nothing was changed"

  bash -n "$installer_path" || die "downloaded release installer failed syntax check; nothing was changed"

  say "rcstack update: installing $latest_tag (overwriting shipped profiles, preserving custom profiles)"
  bash "$installer_path" --sync-shipped-profiles --home "$home_dir" --rcstack-home "$rc_home"
}

main() {
  if [ "$#" -eq 0 ]; then
    usage
    exit 0
  fi
  local subcmd="$1"
  shift
  case "$subcmd" in
    update) cmd_update "$@" ;;
    version | --version | -v) cmd_version "$@" ;;
    help | -h | --help) usage ;;
    *)
      usage >&2
      die "unknown command: $subcmd"
      ;;
  esac
}

main "$@"
