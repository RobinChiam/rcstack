#!/usr/bin/env bash
# adapters/rcstack.sh — installed `rcstack` CLI control plane and GitHub Release updater.
#
#   rcstack verify|state|receipt|log [args...]
#   rcstack status [--repo <dir>] [--home <dir>] [--rcstack-home <dir>] [--check-update]
#   rcstack doctor [--home <dir>] [--rcstack-home <dir>]
#   rcstack profile <list|diff|validate> [args...]
#   rcstack update [--check] [--dry-run] [--force] [--repo <owner/repo>] [--home <dir>] [--rcstack-home <dir>]
#   rcstack version [--home <dir>] [--rcstack-home <dir>]
set -euo pipefail

DEFAULT_GITHUB_REPO="RobinChiam/rcstack"
SKILLS="rc-router rc-setup rc-init rc-doctor rc-retro"
HARNESSES=".agents .claude .codex .gemini .cursor"
MAIN_PROFILE="rcstack-main.yaml"
LEGACY_PROFILES="rcstack-engineering.yaml rcstack-study.yaml rcstack-research.yaml"

usage() {
  cat <<'USAGE'
Usage:
  rcstack verify [args...]       run installed scripts/verify.mjs
  rcstack state [args...]        run installed scripts/rc-state.mjs
  rcstack receipt [args...]      run installed scripts/rc-receipt.mjs
  rcstack log [args...]          run installed scripts/rc-log.mjs
  rcstack status [options]       show installed version, active profile, and repo task state
  rcstack doctor [options]       verify dist, harness symlinks, profiles, and runtime shadow git
  rcstack profile <cmd>          list, diff, or validate machine-local profiles
  rcstack route <playbook>       static profile & playbook routing projection
  rcstack who-reviews <builder>  review_matrix lookup with model identity matching
  rcstack stats [options]        summarize local telemetry.jsonl
  rcstack gate [options]         non-interactive branch / receipt assurance gate
  rcstack rollback [options]     list or restore backed-up machine-local profiles
  rcstack uninstall [options]    remove dist and rcstack symlinks (preserves profiles/runtime by default)
  rcstack update [options]       check for or install the latest GitHub Release
  rcstack version [options]      print the installed rcstack version
  rcstack --help                 show this help

Common options for status, doctor, profile, rollback, update, version, uninstall,
route, who-reviews, stats and gate:
  --home <dir>                 home directory holding harness skill directories (default: $HOME)
  --rcstack-home <dir>         installed runtime home, overriding the default below

Runtime selection:
  status, doctor, profile, rollback and version use --rcstack-home, then a nonempty
  RCSTACK_HOME, then <home>/.rcstack. Harness links stay under the selected home.
  uninstall, route, who-reviews, stats and gate also accept --rcstack-home
  and RCSTACK_HOME. update defaults to <home>/.rcstack.
  verify, state, receipt and log use RCSTACK_HOME to find the installed scripts
  and pass every argument through to the script.

Update options:
  --check                      check GitHub Releases for a newer version; make no changes
  --dry-run                    print the update plan; download and change nothing
  --force                      install the latest release even if already on that version
  --repo <owner/repo>          GitHub repository (default: RobinChiam/rcstack)
  --release-json <file>        read release metadata from a local JSON file instead of GitHub API
  -h, --help                   show this help
USAGE
}

say() { printf '%s\n' "$*"; }
die() {
  printf 'rcstack: error: %s\n' "$*" >&2
  exit 1
}

# An empty value or a following option is never a path (DEC-098).
need_value() {
  case "$2" in
    "" | -h | --*) die "$1 needs a value" ;;
  esac
}

check_no_newlines() {
  case "$*" in
    *$'\n'*) die "paths must not contain a newline" ;;
  esac
}

# One absolute spelling for a selected runtime, so that separators, "." and ".." cannot hide a linked
# root or make installed links look foreign. adapters/install.sh resolves the path the same way.
# Refuses a ".." that leads somewhere else than its text says (DEC-230).
canonical_runtime() {
  local given="$1" out="" rest seg
  case "$given" in
    /*) ;;
    *) given="$PWD/$given" ;;
  esac
  rest="$given/"
  while [ -n "$rest" ]; do
    seg="${rest%%/*}"
    rest="${rest#*/}"
    case "$seg" in
      "" | .) ;;
      ..) out="${out%/*}" ;;
      *) out="$out/$seg" ;;
    esac
  done
  out="${out:-/}"
  if [ -e "$given" ] || [ -e "$out" ]; then
    [ "$given" -ef "$out" ] || die "ambiguous rcstack home: $1 does not resolve to $out; pass its direct path"
  fi
  printf '%s\n' "$out"
}

require_installed_dist() {
  local rc_home="$1"
  local dist="$rc_home/dist"
  if [ -L "$dist" ]; then
    die "$dist is a symbolic link; refusing to use it"
  fi
  if [ ! -d "$dist" ]; then
    die "rcstack is not installed at $dist (run adapters/install.sh first)"
  fi
}

read_installed_meta() {
  local meta_file="$1"
  # A lookup that cannot run is never evidence of absence.
  command -v node >/dev/null 2>&1 || {
    printf 'invalid\t\t\t\n'
    return 0
  }
  node - "$meta_file" <<'NODE' || printf 'invalid\t\t\t\n'
const fs = require('node:fs');
// Only a genuinely absent path means no installation; any other lookup error is invalid (DEC-097).
let stat;
try {
  stat = fs.lstatSync(process.argv[2]);
} catch (err) {
  process.stdout.write(err && err.code === 'ENOENT' ? 'none\t\t\t\n' : 'invalid\t\t\t\n');
  process.exit(0);
}
if (stat.isSymbolicLink()) {
  process.stdout.write('symlink\t\t\t\n');
  process.exit(0);
}
if (!stat.isFile()) {
  process.stdout.write('invalid\t\t\t\n');
  process.exit(0);
}
try {
  const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  // Shell whitespace splitting discards empty tab-separated columns (DEC-075).
  const field = v => typeof v === 'string' && v.length > 0 && v === v.trim() && !/[\u0000-\u001f\u007f]/.test(v);
  const { version, commit_sha: commit, source } = data;
  if (!field(version) || ['none', 'symlink', 'invalid', 'unknown'].includes(version) ||
      !field(commit) || !['local', 'release'].includes(source) ||
      (source === 'release' && commit === 'unknown') ||
      (Object.hasOwn(data, 'dirty') && typeof data.dirty !== 'boolean')) {
    throw new Error('invalid');
  }
  const dirty = data.dirty === undefined ? '' : String(data.dirty);
  process.stdout.write(`${version}\t${commit}\t${source}\t${dirty}\n`);
} catch {
  process.stdout.write('invalid\t\t\t\n');
}
NODE
}

parse_release_json() {
  local json_file="$1"
  local github_repo="$2"
  node - "$json_file" "$github_repo" <<'NODE'
const fs = require('node:fs');
const [jsonFile, repo] = process.argv.slice(2);
// The response is untrusted: quote, escape and shorten its values before printing them.
const show = (v) => JSON.stringify(v.slice(0, 120)).replace(/[^\x20-\x7e]/g,
  (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + (v.length > 120 ? '...' : '');
let data = null;
try {
  data = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
} catch (err) {
  // A syntax error is reported below, because its message would quote the response.
  if (!(err instanceof SyntaxError)) {
    console.error(`failed to read GitHub release JSON: ${err.message}`);
    process.exit(1);
  }
}
if (data === null || typeof data !== 'object' || Array.isArray(data)) {
  console.error('unexpected release response: the body is not a JSON object');
  process.exit(1);
}
const tag = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
if (tag.length > 120 || !/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(tag)) {
  console.error(`latest release has invalid or missing tag_name: ${tag ? show(tag) : '(empty)'}`);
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
  console.error(`refusing unexpected installer asset URL: ${show(url)} (expected ${expectedUrl})`);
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
  if (installed !== 'none') {
    console.error('cannot compare installed version ' + installed);
    process.exit(1);
  }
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

# ---------------------------------------------------------------------------- script wrappers
cmd_wrapper() {
  local script_name="$1"
  shift
  local rc_home="${RCSTACK_HOME:-${HOME:-}/.rcstack}"
  [ -n "${RCSTACK_HOME:-${HOME:-}}" ] || die "no home directory: set \$HOME or \$RCSTACK_HOME"
  check_no_newlines "$rc_home"
  require_installed_dist "$rc_home"
  local script_path="$rc_home/dist/scripts/$script_name"
  if [ -L "$script_path" ] || [ ! -f "$script_path" ]; then
    die "installed script missing or invalid: $script_path"
  fi
  command -v node >/dev/null 2>&1 || die "required command not found: node"
  exec node "$script_path" "$@"
}

cmd_rc_cli() {
  local subcmd="$1"
  shift
  local home_dir="${HOME:-}" rc_home="${RCSTACK_HOME:-}"
  local prev="" arg missing="" as_json=0
  for arg in "$@"; do
    [ "$arg" != "--json" ] || as_json=1
    [ -z "$missing" ] || continue
    if [ -n "$prev" ]; then
      # An empty or long-option token is never a directory (DEC-098).
      case "$arg" in
        "" | --*) missing="$prev" ;;
        *) if [ "$prev" = "--home" ]; then home_dir="$arg"; else rc_home="$arg"; fi ;;
      esac
      prev=""
    else
      case "$arg" in
        --home | --rcstack-home) prev="$arg" ;;
        --home= | --home=--* | --rcstack-home= | --rcstack-home=--*) missing="${arg%%=*}" ;;
        --home=*) home_dir="${arg#*=}" ;;
        --rcstack-home=*) rc_home="${arg#*=}" ;;
      esac
    fi
  done
  [ -n "$missing" ] || missing="$prev"
  local problem=""
  if [ -n "$missing" ]; then
    problem="$missing needs a value"
  elif [ -z "$home_dir" ] && [ -z "$rc_home" ]; then
    problem="no home directory: set \$HOME or pass --home <dir>"
  fi
  if [ -n "$problem" ]; then
    # Same usage-error contract as rc-cli.mjs, reported before dispatch.
    if [ "$as_json" -eq 1 ]; then
      printf '{\n  "status": "ERROR",\n  "error": "%s"\n}\n' "$problem"
      exit 1
    fi
    die "$problem"
  fi
  [ -n "$rc_home" ] || rc_home="${home_dir}/.rcstack"
  check_no_newlines "$rc_home"
  require_installed_dist "$rc_home"
  local cli_script="$rc_home/dist/scripts/rc-cli.mjs"
  if [ -L "$cli_script" ] || [ ! -f "$cli_script" ]; then
    die "installed script missing or invalid: $cli_script"
  fi
  command -v node >/dev/null 2>&1 || die "required command not found: node"
  exec node "$cli_script" "$subcmd" "$@"
}

# ---------------------------------------------------------------------------- version
cmd_version() {
  local home_dir="${HOME:-}" rc_home="${RCSTACK_HOME:-}"
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --home)
        need_value "$1" "${2-}"
        home_dir="$2"
        shift
        ;;
      --home=*)
        need_value --home "${1#*=}"
        home_dir="${1#*=}"
        ;;
      --rcstack-home)
        need_value "$1" "${2-}"
        rc_home="$2"
        shift
        ;;
      --rcstack-home=*)
        need_value --rcstack-home "${1#*=}"
        rc_home="${1#*=}"
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die "unknown argument: $1" ;;
    esac
    shift
  done
  [ -n "$home_dir" ] || [ -n "$rc_home" ] || die "no home directory: set \$HOME or pass --home <dir>"
  check_no_newlines "$home_dir" "$rc_home"
  [ -n "$rc_home" ] || rc_home="${home_dir}/.rcstack"
  command -v node >/dev/null 2>&1 || die "required command not found: node"
  local installed_ver installed_commit installed_source installed_dirty
  IFS=$'\t' read -r installed_ver installed_commit installed_source installed_dirty < <(read_installed_meta "$rc_home/install-meta.json")
  if [ "$installed_ver" = "none" ]; then
    say "rcstack: not installed at $rc_home"
  elif [ "$installed_ver" = "symlink" ] || [ "$installed_ver" = "invalid" ]; then
    die "invalid install metadata at $rc_home/install-meta.json ($installed_ver)"
  else
    say "rcstack $installed_ver (${installed_source:-unknown}, commit ${installed_commit:-unknown})"
  fi
}

# ---------------------------------------------------------------------------- status
has_profile_file() {
  [ -f "$1" ] && [ ! -L "$1" ]
}

needs_shipped_profile() {
  local profiles="$1/profiles" legacy
  if has_profile_file "$profiles/$MAIN_PROFILE"; then return 1; fi
  for legacy in $LEGACY_PROFILES; do
    if ! has_profile_file "$profiles/$legacy"; then return 0; fi
  done
  return 1
}

# A present non-link entry is selected by routing even when it is not a regular file.
blocks_profile_selection() {
  [ -e "$1" ] && [ ! -L "$1" ] && ! has_profile_file "$1"
}

describe_active_profile() {
  local rc_home="$1"
  local main_local="$rc_home/profiles/$MAIN_PROFILE"
  if has_profile_file "$main_local"; then
    printf 'local consolidated (%s)\n' "$main_local"
    return 0
  fi
  if blocks_profile_selection "$main_local"; then
    printf 'unavailable for all domains (local entry %s is not a regular file)\n' "$main_local"
    return 1
  fi
  local legacy_found="" legacy
  for legacy in $LEGACY_PROFILES; do
    if has_profile_file "$rc_home/profiles/$legacy"; then
      legacy_found="${legacy_found:+$legacy_found, }$legacy"
    elif blocks_profile_selection "$rc_home/profiles/$legacy"; then
      printf 'unavailable for one or more domains (local entry %s is not a regular file)\n' "$rc_home/profiles/$legacy"
      return 1
    fi
  done
  local shipped="$rc_home/dist/defaults/profiles/$MAIN_PROFILE"
  if ! needs_shipped_profile "$rc_home"; then
    printf 'legacy domain profile(s) (%s)\n' "$legacy_found"
  elif ! has_profile_file "$shipped"; then
    printf 'unavailable for one or more domains (shipped default %s is absent or unusable)\n' "$shipped"
    return 1
  elif [ -n "$legacy_found" ]; then
    printf 'legacy domain profile(s) (%s) and shipped default (%s)\n' "$legacy_found" "$shipped"
  else
    printf 'shipped default (%s)\n' "$shipped"
  fi
}

cmd_status() {
  local home_dir="${HOME:-}" rc_home="${RCSTACK_HOME:-}" repo_dir="" check_update=0 release_json=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --repo)
        need_value "$1" "${2-}"
        repo_dir="$2"
        shift
        ;;
      --repo=*)
        need_value --repo "${1#*=}"
        repo_dir="${1#*=}"
        ;;
      --home)
        need_value "$1" "${2-}"
        home_dir="$2"
        shift
        ;;
      --home=*)
        need_value --home "${1#*=}"
        home_dir="${1#*=}"
        ;;
      --rcstack-home)
        need_value "$1" "${2-}"
        rc_home="$2"
        shift
        ;;
      --rcstack-home=*)
        need_value --rcstack-home "${1#*=}"
        rc_home="${1#*=}"
        ;;
      --check-update) check_update=1 ;;
      --release-json)
        need_value "$1" "${2-}"
        release_json="$2"
        shift
        ;;
      --release-json=*)
        need_value --release-json "${1#*=}"
        release_json="${1#*=}"
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die "unknown argument: $1" ;;
    esac
    shift
  done

  [ -n "$home_dir" ] || die "no home directory: set \$HOME or pass --home <dir>"
  check_no_newlines "$home_dir" "$rc_home" "$repo_dir" "$release_json"
  [ -n "$rc_home" ] || rc_home="$home_dir/.rcstack"
  require_installed_dist "$rc_home"
  command -v node >/dev/null 2>&1 || die "required command not found: node"

  local installed_ver installed_commit installed_source installed_dirty
  IFS=$'\t' read -r installed_ver installed_commit installed_source installed_dirty < <(read_installed_meta "$rc_home/install-meta.json")
  if [ "$installed_ver" = "none" ] || [ "$installed_ver" = "symlink" ] || [ "$installed_ver" = "invalid" ]; then
    die "install metadata missing or invalid at $rc_home/install-meta.json ($installed_ver)"
  fi

  local active_profile
  active_profile="$(describe_active_profile "$rc_home")" || die "routing profile $active_profile"

  say "rcstack status"
  say "  version:       $installed_ver (${installed_source:-unknown}, commit ${installed_commit:-unknown}, dirty: ${installed_dirty:-unknown})"
  say "  rcstack home:  $rc_home"
  say "  profile:       $active_profile"

  if [ -n "$repo_dir" ]; then
    [ -d "$repo_dir" ] || die "repository directory does not exist: $repo_dir"
  elif command -v git >/dev/null 2>&1; then
    repo_dir="$(git rev-parse --show-toplevel 2>/dev/null || true)"
  fi

  if [ -n "$repo_dir" ]; then
    local state_script="$rc_home/dist/scripts/rc-state.mjs"
    [ -f "$state_script" ] && [ ! -L "$state_script" ] || die "installed script missing: $state_script"
    local reconcile_out="" reconcile_rc=0
    set +e
    # Stdout is parsed as JSON; stderr goes to the operator, since node may add warnings to it.
    reconcile_out="$(node "$state_script" reconcile --repo "$repo_dir" --runtime-dir "$rc_home/runtime")"
    reconcile_rc=$?
    set -e
    if [ "$reconcile_rc" -ne 0 ] && [ "$reconcile_rc" -ne 2 ]; then
      die "rc-state reconcile failed for $repo_dir (exit $reconcile_rc)"
    fi
    # The summary lacks the route, so an active task also needs the read-only full view
    # (DEC-080). It carries the private goal, so it travels only through fd 3, never argv.
    local has_state show_out="" show_rc=0
    has_state="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).state ? "1" : "0")' -- "$reconcile_out")" ||
      die "rc-state reconcile output unreadable for $repo_dir"
    if [ "$has_state" = "1" ]; then
      set +e
      show_out="$(node "$state_script" show --json --repo "$repo_dir" --runtime-dir "$rc_home/runtime" 2>/dev/null)"
      show_rc=$?
      set -e
      [ "$show_rc" -eq 0 ] || die "task details unavailable for $repo_dir (rc-state show exited $show_rc)"
    fi
    node - "$reconcile_out" "$repo_dir" 3<<<"$show_out" <<'NODE' || die "task details unavailable or inconsistent for $repo_dir"
const fs = require('node:fs');
const [raw, repoDir] = process.argv.slice(2);
const data = JSON.parse(raw);
const g = data.git || {};
const lines = [`  repo:          ${repoDir}`,
  `  branch:        ${g.branch || 'unknown'} (head ${(g.head_sha || '').slice(0, 12) || 'unknown'}, dirty paths: ${g.dirty_paths ?? 0})`];
if (!data.state) {
  lines.push('  task state:    none');
} else {
  const s = data.state;
  let d;
  try {
    d = JSON.parse(fs.readFileSync(3, 'utf8'));
  } catch {
    process.exit(1);
  }
  const same = d && typeof d === 'object' &&
    ['rev', 'phase', 'branch', 'base_sha', 'head_sha', 'achieved_assurance'].every((k) => s[k] !== undefined && d[k] === s[k]);
  const route = same && [d.profile, d.playbook].every((v) => typeof v === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(v)) &&
    Number.isInteger(d.risk_tier) && d.risk_tier >= 0 && d.risk_tier <= 3 && /^A[0-3]$/.test(d.required_assurance);
  if (!route) {
    console.error('rcstack: full task view does not match the reconciled task (concurrent change or corrupt state)');
    process.exit(1);
  }
  const syncLabel = data.in_sync ? 'in_sync' : `DRIFT (${(data.drift || []).length} issue(s))`;
  lines.push(`  task state:    ${s.phase} (${d.profile}/${d.playbook}, T${d.risk_tier}, achieved ${s.achieved_assurance} / floor ${d.required_assurance}, ${syncLabel})`);
}
console.log(lines.join('\n'));
NODE
  else
    say "  repo:          none (not in a git repository)"
  fi

  if [ "$check_update" -eq 1 ]; then
    say ""
    local upd_args=(--check --home "$home_dir" --rcstack-home "$rc_home")
    if [ -n "$release_json" ]; then
      upd_args+=(--release-json "$release_json")
    fi
    cmd_update "${upd_args[@]}"
  fi
}

# ---------------------------------------------------------------------------- doctor
# True when link $1, whose text is $2, names the entry $3 through another spelling of the same place,
# such as a linked parent directory (DEC-230).
link_names_entry() {
  case "$2" in
    /*) ;;
    *) return 1 ;;
  esac
  [ ! -L "$2" ] && [ "${2%/*}" -ef "${3%/*}" ] && [ "$1" -ef "$3" ]
}

cmd_doctor() {
  local home_dir="${HOME:-}" rc_home="${RCSTACK_HOME:-}"
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --home)
        need_value "$1" "${2-}"
        home_dir="$2"
        shift
        ;;
      --home=*)
        need_value --home "${1#*=}"
        home_dir="${1#*=}"
        ;;
      --rcstack-home)
        need_value "$1" "${2-}"
        rc_home="$2"
        shift
        ;;
      --rcstack-home=*)
        need_value --rcstack-home "${1#*=}"
        rc_home="${1#*=}"
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die "unknown argument: $1" ;;
    esac
    shift
  done

  [ -n "$home_dir" ] || die "no home directory: set \$HOME or pass --home <dir>"
  check_no_newlines "$home_dir" "$rc_home"
  [ -n "$rc_home" ] || rc_home="$home_dir/.rcstack"
  rc_home="$(canonical_runtime "$rc_home")" || exit 1
  command -v node >/dev/null 2>&1 || die "required command not found: node"
  command -v git >/dev/null 2>&1 || die "required command not found: git"

  local dist="$rc_home/dist"
  local checks=0 failures=0
  pass() {
    checks=$((checks + 1))
    say "[PASS] $*"
  }
  fail() {
    checks=$((checks + 1))
    failures=$((failures + 1))
    say "[FAIL] $*"
  }

  # Uninstall refuses a linked root, so doctor may not call it healthy however its links are spelled.
  if [ -L "$rc_home" ]; then
    fail "rcstack home $rc_home is a symbolic link, which uninstall refuses (fix: select the directory it points to)"
  fi

  # 1. install-meta.json
  local meta_file="$rc_home/install-meta.json"
  local m_ver m_commit m_source m_dirty
  IFS=$'\t' read -r m_ver m_commit m_source m_dirty < <(read_installed_meta "$meta_file")
  if [ "$m_ver" = "none" ]; then
    fail "install-meta.json missing at $meta_file (fix: run bash adapters/install.sh)"
  elif [ "$m_ver" = "symlink" ] || [ "$m_ver" = "invalid" ] || [ "$m_ver" = "unknown" ] || [ -z "$m_commit" ] || [ -z "$m_source" ]; then
    fail "install-meta.json is invalid or a symlink at $meta_file (fix: re-run bash adapters/install.sh)"
  else
    pass "install-meta.json valid (version $m_ver, source $m_source, commit ${m_commit:0:12})"
  fi

  # 2. dist/ directory, read-only permissions, 5 skills, bin/rcstack
  if [ -L "$dist" ] || [ ! -d "$dist" ]; then
    fail "dist directory missing or is a symlink at $dist (fix: run bash adapters/install.sh)"
  else
    local ro_ok
    ro_ok="$(node -e 'const fs=require("node:fs");const m=fs.statSync(process.argv[1]).mode;process.stdout.write((m & 0o222)===0 ? "yes" : "no")' "$dist")"
    if [ "$ro_ok" = "yes" ]; then
      pass "dist directory $dist exists and is read-only"
    else
      fail "dist directory $dist is writable (fix: re-run bash adapters/install.sh to restore read-only dist)"
    fi

    local skill_errors="" skill extra_names
    for skill in $SKILLS; do
      if [ ! -f "$dist/skills/$skill/SKILL.md" ]; then
        skill_errors="${skill_errors:+$skill_errors; }missing $skill/SKILL.md"
      fi
    done
    if [ -L "$dist/skills" ]; then
      skill_errors="${skill_errors:+$skill_errors; }$dist/skills is a symbolic link"
    elif [ -d "$dist/skills" ]; then
      # Every entry, hidden ones included, compared by whole filename (DEC-077). The installer copies
      # no links, so one anywhere in the tree would load other content than the installed (DEC-234).
      if extra_names="$(node - "$dist/skills" $SKILLS <<'NODE'
const fs = require('node:fs');
const [directory, ...skills] = process.argv.slice(2);
const extra = fs.readdirSync(directory).filter(name => !skills.includes(name)).sort();
const links = [];
const walk = (relative) => {
  for (const item of fs.readdirSync(directory + '/' + relative, { withFileTypes: true })) {
    if (item.isSymbolicLink()) links.push(relative + item.name);
    else if (item.isDirectory()) walk(relative + item.name + '/');
  }
};
walk('');
process.stdout.write([...extra.map(name => 'unexpected skill ' + JSON.stringify(name)),
  ...links.sort().map(name => 'symbolic link ' + JSON.stringify(name))].join(', '));
NODE
      )"; then
        [ -z "$extra_names" ] || skill_errors="${skill_errors:+$skill_errors; }$extra_names"
      else
        skill_errors="${skill_errors:+$skill_errors; }cannot list $dist/skills"
      fi
    fi
    if [ -z "$skill_errors" ]; then
      pass "dist/skills holds exactly the 5 approved skills"
    else
      fail "dist/skills invalid: $skill_errors (fix: re-run bash adapters/install.sh)"
    fi

    if [ ! -L "$dist/bin/rcstack" ] && [ -f "$dist/bin/rcstack" ] && [ -x "$dist/bin/rcstack" ]; then
      pass "dist/bin/rcstack exists and is executable"
    else
      fail "dist/bin/rcstack missing, symlinked, or not executable (fix: re-run bash adapters/install.sh)"
    fi
  fi

  # 3. 25 harness symlinks + CLI symlink
  local link_errors=0 harness dest target current
  for harness in $HARNESSES; do
    for skill in $SKILLS; do
      dest="$home_dir/$harness/skills/$skill"
      target="$dist/skills/$skill"
      if [ -L "$dest" ]; then
        current="$(readlink "$dest")"
        if [ "$current" != "$target" ] && ! link_names_entry "$dest" "$current" "$target"; then
          fail "harness link misdirected: $dest -> $current (expected -> $target; fix: re-run bash adapters/install.sh)"
          link_errors=$((link_errors + 1))
        elif [ ! -e "$dest" ]; then
          fail "harness link dangling: $dest -> $current (fix: re-run bash adapters/install.sh)"
          link_errors=$((link_errors + 1))
        elif [ -L "$target" ] || [ -L "$dist/skills" ]; then
          fail "harness link leads through a symbolic link inside dist: $dest -> $current (fix: re-run bash adapters/install.sh)"
          link_errors=$((link_errors + 1))
        fi
      elif [ -e "$dest" ]; then
        fail "harness non-symlink collision: $dest (fix: move aside and re-run bash adapters/install.sh)"
        link_errors=$((link_errors + 1))
      else
        fail "harness link missing: $dest (fix: re-run bash adapters/install.sh)"
        link_errors=$((link_errors + 1))
      fi
    done
  done
  if [ "$link_errors" -eq 0 ]; then
    pass "all 25 harness skill symlinks point cleanly to $dist/skills/*"
  fi

  local cli_dest="$home_dir/.local/bin/rcstack"
  local cli_target="$dist/bin/rcstack"
  if [ -L "$cli_dest" ]; then
    current="$(readlink "$cli_dest")"
    if [ "$current" != "$cli_target" ] && ! link_names_entry "$cli_dest" "$current" "$cli_target"; then
      fail "CLI link misdirected: $cli_dest -> $current (expected -> $cli_target; fix: re-run bash adapters/install.sh)"
    elif [ ! -e "$cli_dest" ]; then
      fail "CLI link dangling: $cli_dest -> $current (fix: re-run bash adapters/install.sh)"
    else
      pass "CLI symlink $cli_dest -> $cli_target"
    fi
  elif [ -e "$cli_dest" ]; then
    fail "CLI non-symlink collision: $cli_dest (fix: move aside and re-run bash adapters/install.sh)"
  else
    fail "CLI symlink missing: $cli_dest (fix: re-run bash adapters/install.sh)"
  fi

  # 4. Profiles
  local verify_script="$dist/scripts/verify.mjs"
  local schema_file="$dist/defaults/profiles/schema.json"
  if [ -L "$dist" ] || [ ! -d "$dist" ]; then
    fail "skipping profile validation: dist directory at $dist is missing or a symlink"
  elif [ ! -L "$verify_script" ] && [ -f "$verify_script" ] && [ ! -L "$schema_file" ] && [ -f "$schema_file" ]; then
    local pfile p_out
    if [ -d "$rc_home/profiles" ]; then
      for pfile in "$rc_home"/profiles/*.yaml; do
        [ -e "$pfile" ] || [ -L "$pfile" ] || continue
        if [ -L "$pfile" ] || [ ! -f "$pfile" ]; then
          fail "profile $pfile is not a regular file"
        elif p_out="$(node "$verify_script" --profile "$pfile" --schema "$schema_file" --quiet 2>&1)"; then
          pass "profile $pfile passes verify.mjs --profile"
        else
          fail "profile $pfile failed validation: $(printf '%s' "$p_out" | tr '\n' ' ')"
        fi
      done
    fi
    if needs_shipped_profile "$rc_home"; then
      local default_profile="$dist/defaults/profiles/$MAIN_PROFILE"
      if has_profile_file "$default_profile" && node "$verify_script" --profile "$default_profile" --schema "$schema_file" --quiet >/dev/null 2>&1; then
        pass "shipped default $default_profile is valid for domains without local profiles"
      else
        fail "shipped default $default_profile is unavailable or invalid for domains without local profiles"
      fi
    fi
  else
    fail "cannot validate profiles: verify.mjs or schema.json missing in $dist"
  fi

  # 5. Shadow git runtime
  local rt_dir="$rc_home/runtime"
  if [ -L "$rt_dir/.git" ] || [ ! -d "$rt_dir/.git" ]; then
    fail "runtime shadow git repository missing or symlinked at $rt_dir/.git (fix: re-run bash adapters/install.sh)"
  else
    local remotes
    if ! remotes="$(git --git-dir="$rt_dir/.git" remote 2>/dev/null)"; then
      fail "runtime shadow git $rt_dir/.git is not a readable Git repository (fix: inspect or restore $rt_dir/.git; do not replace it with a parent repository)"
    elif [ -n "$remotes" ]; then
      fail "runtime shadow git $rt_dir has configured remote(s): $(printf '%s' "$remotes" | tr '\n' ' ') (fix: remove remotes from $rt_dir)"
    else
      pass "runtime shadow git $rt_dir initialized with no remotes"
    fi
  fi

  say ""
  if [ "$failures" -eq 0 ]; then
    say "rcstack doctor: $checks checks, $checks passed, 0 failed -> PASS"
    return 0
  else
    say "rcstack doctor: $checks checks, $((checks - failures)) passed, $failures failed -> FAIL"
    return 1
  fi
}

# ---------------------------------------------------------------------------- profile
# Checks profile $3 against schema $2 with the functions that the installed verifier $1 exports, and
# prints the report of verify.mjs --profile. The profile must be a regular file and not a link. It is
# opened once, without following a link or waiting on a pipe, and only the bytes read from that
# descriptor are judged, so an entry swapped in later is never read (DEC-233).
check_profile_file() {
  node --input-type=module - "$@" <<'NODE'
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [verifier, schemaPath, given] = process.argv.slice(2);
process.argv.length = 1; // The verifier must not take "-" for its own path.
const { Report, checkProfileDocument, checkSchemaKeywords } = await import(pathToFileURL(verifier).href);
const file = path.resolve(given);

function readProfile() {
  const refuse = () => { throw new Error(`${file} is not a regular file`); };
  const found = fs.lstatSync(file, { throwIfNoEntry: false });
  if (found && !found.isFile()) refuse();
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!fs.fstatSync(fd).isFile()) refuse();
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

// The errors that a check returns, or the reason that it could not run.
const errorsOf = (check) => {
  try {
    return check() ?? [];
  } catch (err) {
    return [err.message];
  }
};
const report = new Report();
let schema;
const usable = report.check(`schema ${path.resolve(schemaPath)} is usable`, errorsOf(() => {
  schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  checkSchemaKeywords(schema);
}));
if (usable) {
  report.check(`profile ${file} parses (strict YAML), satisfies the schema, and keeps reviewer != builder`,
    errorsOf(() => checkProfileDocument(readProfile(), schema).errors));
}
for (const { ok, name, errors } of report.results) {
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}`);
  for (const error of errors) console.log(`       - ${error.replace(/\n/g, '\n         ')}`);
}
const failed = report.failures.length;
console.log(`verify --profile: ${report.results.length} checks, ${report.results.length - failed} passed, ${failed} failed -> ${report.ok ? 'PASS' : 'FAIL'}`);
process.exitCode = report.ok ? 0 : 1;
NODE
}

cmd_profile() {
  if [ "$#" -eq 0 ]; then
    die "profile needs a subcommand: list | diff | validate"
  fi
  local sub="$1"
  shift
  local home_dir="${HOME:-}" rc_home="${RCSTACK_HOME:-}" target_file=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --home)
        need_value "$1" "${2-}"
        home_dir="$2"
        shift
        ;;
      --home=*)
        need_value --home "${1#*=}"
        home_dir="${1#*=}"
        ;;
      --rcstack-home)
        need_value "$1" "${2-}"
        rc_home="$2"
        shift
        ;;
      --rcstack-home=*)
        need_value --rcstack-home "${1#*=}"
        rc_home="${1#*=}"
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      -*)
        die "unknown argument for profile $sub: $1"
        ;;
      *)
        if [ "$sub" = "validate" ] && [ -z "$target_file" ]; then
          target_file="$1"
        else
          die "unexpected argument for profile $sub: $1"
        fi
        ;;
    esac
    shift
  done

  [ -n "$home_dir" ] || die "no home directory: set \$HOME or pass --home <dir>"
  check_no_newlines "$home_dir" "$rc_home" "$target_file"
  [ -n "$rc_home" ] || rc_home="$home_dir/.rcstack"
  require_installed_dist "$rc_home"
  local dist="$rc_home/dist"

  case "$sub" in
    list)
      local active
      active="$(describe_active_profile "$rc_home")" || true
      say "rcstack profile list"
      say "  active:        $active"
      say "  profiles dir:  $rc_home/profiles"
      local found=0 f
      if [ -d "$rc_home/profiles" ]; then
        for f in "$rc_home"/profiles/*.yaml; do
          [ -e "$f" ] || [ -L "$f" ] || continue
          found=1
          local name
          name="$(basename "$f")"
          if [ "$name" = "$MAIN_PROFILE" ] && has_profile_file "$f"; then
            say "  - $name (active primary)"
          else
            say "  - $name"
          fi
        done
      fi
      if [ "$found" -eq 0 ] && has_profile_file "$dist/defaults/profiles/$MAIN_PROFILE"; then
        say "  (no machine-local *.yaml profiles; using shipped default)"
      elif [ "$found" -eq 0 ]; then
        say "  (no machine-local *.yaml profiles)"
      fi
      local bak_found=0 b
      if [ -d "$rc_home/profiles" ]; then
        for b in "$rc_home"/profiles/.*.bak-*; do
          [ -e "$b" ] || [ -L "$b" ] || continue
          if [ "$bak_found" -eq 0 ]; then
            say "  backups:"
            bak_found=1
          fi
          say "  - $(basename "$b")"
        done
      fi
      ;;
    diff)
      local shipped="$dist/defaults/profiles/$MAIN_PROFILE"
      local local_main="$rc_home/profiles/$MAIN_PROFILE"
      [ -f "$shipped" ] && [ ! -L "$shipped" ] || die "shipped default profile missing: $shipped"
      [ -f "$local_main" ] && [ ! -L "$local_main" ] || die "local profile missing or symlinked: $local_main"
      local cmp_rc=0 cmp_error
      # A prefix difference can produce an EOF notice, even though comparison succeeded.
      cmp_error="$(cmp "$shipped" "$local_main" 2>&1)" || cmp_rc=$?
      if [ "$cmp_rc" -eq 0 ]; then
        say "rcstack profile diff: no drift (matches shipped default)"
        return 0
      fi
      [ "$cmp_rc" -eq 1 ] || die "profile comparison failed (cmp exit $cmp_rc) ${cmp_error}"
      command -v diff >/dev/null 2>&1 || die "required command not found: diff"
      local diff_rc=0
      diff -u "$shipped" "$local_main" || diff_rc=$?
      [ "$diff_rc" -le 1 ] || die "profile comparison failed (diff exit $diff_rc)"
      ;;
    validate)
      command -v node >/dev/null 2>&1 || die "required command not found: node"
      local verify_script="$dist/scripts/verify.mjs"
      local schema_file="$dist/defaults/profiles/schema.json"
      [ -f "$verify_script" ] && [ ! -L "$verify_script" ] || die "installed script missing: $verify_script"
      [ -f "$schema_file" ] && [ ! -L "$schema_file" ] || die "installed schema missing: $schema_file"
      if [ -n "$target_file" ]; then
        check_profile_file "$verify_script" "$schema_file" "$target_file"
        return $?
      fi
      local count=0 failed=0 pf
      if [ -d "$rc_home/profiles" ]; then
        for pf in "$rc_home"/profiles/*.yaml; do
          [ -e "$pf" ] || [ -L "$pf" ] || continue
          count=$((count + 1))
          if ! check_profile_file "$verify_script" "$schema_file" "$pf"; then
            failed=$((failed + 1))
          fi
        done
      fi
      if [ "$count" -eq 0 ]; then
        die "no machine-local *.yaml profiles found in $rc_home/profiles"
      fi
      [ "$failed" -eq 0 ]
      ;;
    *)
      die "unknown profile subcommand: $sub (expected: list | diff | validate)"
      ;;
  esac
}

# ---------------------------------------------------------------------------- update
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
        need_value "$1" "${2-}"
        home_dir="$2"
        shift
        ;;
      --home=*)
        need_value --home "${1#*=}"
        home_dir="${1#*=}"
        ;;
      --rcstack-home)
        need_value "$1" "${2-}"
        rc_home="$2"
        shift
        ;;
      --rcstack-home=*)
        need_value --rcstack-home "${1#*=}"
        rc_home="${1#*=}"
        ;;
      --release-json)
        need_value "$1" "${2-}"
        release_json="$2"
        shift
        ;;
      --release-json=*)
        need_value --release-json "${1#*=}"
        release_json="${1#*=}"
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

  [[ "$github_repo" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || die "--repo must match owner/repo (got: $github_repo)"
  [ -n "$home_dir" ] || die "no home directory: set \$HOME or pass --home <dir>"
  check_no_newlines "$home_dir" "$rc_home" "$release_json"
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

  local installed_ver installed_commit installed_source installed_dirty
  IFS=$'\t' read -r installed_ver installed_commit installed_source installed_dirty < <(read_installed_meta "$rc_home/install-meta.json")
  if [ "$installed_ver" = "symlink" ] || [ "$installed_ver" = "invalid" ]; then
    die "invalid install metadata at $rc_home/install-meta.json ($installed_ver)"
  fi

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
        local update_cmd="rcstack update"
        if [ "$home_dir" != "${HOME:-}" ] || [ "$rc_home" != "${HOME:-}/.rcstack" ]; then
          update_cmd+="$(printf ' --home %q --rcstack-home %q' "$home_dir" "$rc_home")"
        fi
        if [ "$github_repo" != "$DEFAULT_GITHUB_REPO" ]; then
          update_cmd+="$(printf ' --repo %q' "$github_repo")"
        fi
        say "  next:          run '$update_cmd' to install $latest_tag"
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
  local installer_rc=0
  bash "$installer_path" --sync-shipped-profiles --home "$home_dir" --rcstack-home "$rc_home" || installer_rc=$?
  if [ "$installer_rc" -ne 0 ]; then
    printf 'rcstack: error: release installer failed with exit status %s; %s was not confirmed\n' "$installer_rc" "$latest_tag" >&2
    exit "$installer_rc"
  fi
  # An empty or foreign installer can exit 0 without installing anything.
  IFS=$'\t' read -r installed_ver installed_commit installed_source installed_dirty < <(read_installed_meta "$rc_home/install-meta.json")
  [ "$installed_ver" = "$latest_ver" ] ||
    die "release installer finished, but $rc_home/install-meta.json records version $installed_ver, expected $latest_ver"
}

# ---------------------------------------------------------------------------- rollback
# Puts the staged profile $1 in place of $2 without ever overwriting a file. A different current
# profile is moved to the backup name $3, so the backup holds its very last content, and the staged one
# is then published only if nothing took its place. Prints "displaced", "same" or "absent", or the
# reason for a failure (DEC-232).
publish_profile() {
  node - "$@" <<'NODE'
const fs = require('node:fs');
const [staged, target, backup] = process.argv.slice(2);
// A signal must not separate the two steps: a handler cannot run before this synchronous script ends.
// The shell holds the same signals; node resets inherited ones, so it needs its own.
for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) process.on(signal, () => {});
const entry = (file) => fs.lstatSync(file, { throwIfNoEntry: false });

// Identical content needs no replacement, only the mode that a restored profile has.
function alreadyRestored() {
  let fd;
  try {
    fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    if (!fs.fstatSync(fd).isFile() || !fs.readFileSync(fd).equals(fs.readFileSync(staged))) return false;
    fs.fchmodSync(fd, fs.statSync(staged).mode & 0o777);
    return true;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Fails with EEXIST when anything is at the target.
function publish() {
  try {
    fs.linkSync(staged, target);
  } catch (err) {
    if (err.code === 'EEXIST') throw err;
    fs.copyFileSync(staged, target, fs.constants.COPYFILE_EXCL); // No hard links here.
  }
}

// Makes the displaced profile current again. Returns what the user must know if that failed.
function putBack() {
  try {
    fs.linkSync(backup, target);
  } catch {
    try {
      if (entry(target)) return `; ${target} was saved again and kept, and the version before it is ${backup}`;
      fs.renameSync(backup, target);
      return '';
    } catch (err) {
      return `; putting the previous profile back failed too (${err.message}): move ${backup} back to ${target}`;
    }
  }
  try {
    fs.unlinkSync(backup);
  } catch {
    // The profile is current; the second name is only one more backup.
  }
  return '';
}

function restore() {
  const current = entry(target);
  const refusal = `refusing to overwrite non-regular target: ${target}`;
  if (current && !current.isFile()) throw new Error(refusal);
  if (current && alreadyRestored()) return 'same';
  if (current) {
    if (entry(backup)) throw new Error(`backup name is already taken: ${backup}`);
    fs.renameSync(target, backup);
  }
  try {
    // Something else can take the name after the check above.
    if (current && !entry(backup)?.isFile()) throw new Error(refusal);
    publish();
  } catch (err) {
    if (err.code === 'EEXIST') {
      throw new Error(`${target} changed during the rollback; the new version was kept` +
        (current ? `, and the version before it is ${backup}` : ''));
    }
    throw new Error(err.message + (current ? putBack() : ''));
  }
  return current ? 'displaced' : 'absent';
}

try {
  process.stdout.write(restore());
} catch (err) {
  process.stdout.write(err.message);
  process.exitCode = 1;
}
NODE
}

cmd_rollback() {
  local list_only=0 use_latest=0 dry_run=0 named=0
  local backup_name="" home_dir="${HOME:-}" rc_home="${RCSTACK_HOME:-}"
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --list) list_only=1 ;;
      --latest) use_latest=1 ;;
      --dry-run) dry_run=1 ;;
      --profile)
        [ "$#" -ge 2 ] || die "--profile needs a backup filename"
        backup_name="$2"
        named=1
        shift
        ;;
      --profile=*)
        backup_name="${1#*=}"
        named=1
        ;;
      --home)
        need_value "$1" "${2-}"
        home_dir="$2"
        shift
        ;;
      --home=*)
        need_value --home "${1#*=}"
        home_dir="${1#*=}"
        ;;
      --rcstack-home)
        need_value "$1" "${2-}"
        rc_home="$2"
        shift
        ;;
      --rcstack-home=*)
        need_value --rcstack-home "${1#*=}"
        rc_home="${1#*=}"
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die "unknown argument for rollback: $1" ;;
    esac
    shift
  done

  if [ $((list_only + use_latest + named)) -gt 1 ]; then
    die "--list, --latest and --profile cannot be combined"
  fi
  if [ "$named" -eq 1 ] && [ -z "$backup_name" ]; then die "--profile needs a backup filename"; fi

  [ -n "$home_dir" ] || die "no home directory: set \$HOME or pass --home <dir>"
  check_no_newlines "$home_dir" "$rc_home" "$backup_name"
  [ -n "$rc_home" ] || rc_home="$home_dir/.rcstack"
  require_installed_dist "$rc_home"
  local dist="$rc_home/dist"
  local profiles_dir="$rc_home/profiles"
  if [ -L "$profiles_dir" ] || [ ! -d "$profiles_dir" ]; then
    die "profiles directory missing or is a symbolic link: $profiles_dir"
  fi

  if [ "$use_latest" -eq 0 ] && [ "$named" -eq 0 ]; then
    say "rcstack rollback --list ($profiles_dir)"
    local found=0 b
    for b in "$profiles_dir"/.*.yaml.bak-*; do
      [ -e "$b" ] || [ -L "$b" ] || continue
      found=1
      say "  - $(basename "$b")"
    done
    if [ "$found" -eq 0 ]; then
      say "  (no profile backups found)"
    fi
    return 0
  fi

  if [ "$use_latest" -eq 1 ]; then
    local latest="" b base
    for b in "$profiles_dir"/."$MAIN_PROFILE".bak-*; do
      [ -f "$b" ] && [ ! -L "$b" ] || continue
      base="$(basename "$b")"
      [[ "$base" =~ ^\.[A-Za-z0-9._-]+\.yaml\.bak-[0-9T]+Z(-[0-9]+)?$ ]] || continue
      latest="$base"
    done
    [ -n "$latest" ] || die "no $MAIN_PROFILE backups found in $profiles_dir"
    backup_name="$latest"
  fi

  # Strict bare backup filename: rejects /, .., and arbitrary paths.
  case "$backup_name" in
    */* | *..*) die "invalid backup filename (must be a bare filename in $profiles_dir): $backup_name" ;;
  esac
  [[ "$backup_name" =~ ^\.[A-Za-z0-9._-]+\.yaml\.bak-[0-9T]+Z(-[0-9]+)?$ ]] ||
    die "invalid backup filename format: $backup_name"

  local backup_path="$profiles_dir/$backup_name"
  [ ! -L "$backup_path" ] && [ -f "$backup_path" ] ||
    die "backup file missing or is a symbolic link: $backup_path"

  local target_name="${backup_name#.}"
  target_name="${target_name%.bak-*}"
  local target_path="$profiles_dir/$target_name"

  # Only an absent target or a regular file can be replaced; publish_profile checks again (DEC-231).
  if [ -L "$target_path" ] || { [ -e "$target_path" ] && [ ! -f "$target_path" ]; }; then
    die "refusing to overwrite non-regular target: $target_path"
  fi

  command -v node >/dev/null 2>&1 || die "required command not found: node"
  local verify_script="$dist/scripts/verify.mjs"
  local schema_file="$dist/defaults/profiles/schema.json"
  [ ! -L "$verify_script" ] && [ -f "$verify_script" ] && [ ! -L "$schema_file" ] && [ -f "$schema_file" ] ||
    die "installed verifier or schema missing in $dist"

  if [ "$dry_run" -eq 1 ]; then
    if ! node "$verify_script" --profile "$backup_path" --schema "$schema_file" --quiet >/dev/null 2>&1; then
      die "backup $backup_name failed profile validation; refusing to restore"
    fi
    say "rcstack rollback (DRY RUN)"
    say "  backup:  $backup_path"
    say "  target:  $target_path"
    if [ -f "$target_path" ] && ! cmp -s "$backup_path" "$target_path"; then
      say "[dry-run] would back up current $target_name to $profiles_dir/.${target_name}.bak-<timestamp>-<pid>"
    fi
    say "[dry-run] would validate $backup_name (PASS) and atomically restore it to $target_path with mode 0600"
    say "rcstack rollback: dry run complete; nothing changed"
    return 0
  fi

  # Copy first, then validate the staged copy to prevent TOCTOU swaps before mv.
  ROLLBACK_TMP=""
  cleanup_rollback() {
    if [ -n "$ROLLBACK_TMP" ] && [ -f "$ROLLBACK_TMP" ]; then
      rm -f "$ROLLBACK_TMP" 2>/dev/null || true
    fi
  }
  trap cleanup_rollback EXIT
  ROLLBACK_TMP="$(mktemp "$profiles_dir/.rollback.XXXXXX")"
  cp "$backup_path" "$ROLLBACK_TMP"
  chmod u+w "$ROLLBACK_TMP"
  if ! node "$verify_script" --profile "$ROLLBACK_TMP" --schema "$schema_file" --quiet >/dev/null 2>&1; then
    die "backup $backup_name failed profile validation; refusing to restore"
  fi

  local pre_bak="$profiles_dir/.${target_name}.bak-$(date -u +%Y%m%dT%H%M%SZ)-$$" outcome
  # Until the outcome is reported, a signal is only recorded: the staged copy must outlive the two
  # steps. The subshell ignores it, because a trap does not carry over into a command substitution.
  local held="" publish_rc=0
  trap 'held=129' HUP
  trap 'held=130' INT
  trap 'held=143' TERM
  outcome="$(trap '' HUP INT TERM; publish_profile "$ROLLBACK_TMP" "$target_path" "$pre_bak")" || publish_rc=$?
  cleanup_rollback
  ROLLBACK_TMP=""
  if [ "$publish_rc" -ne 0 ]; then
    printf 'rcstack: error: %s\n' "${outcome:-the rollback was interrupted; if $target_path is missing, its last version is $pre_bak}" >&2
    exit "${held:-1}"
  fi
  if [ "$outcome" = "displaced" ]; then
    say "rcstack rollback: backed up current $target_name to $pre_bak"
  fi
  say "rcstack rollback: restored $backup_name -> $target_path"
  if [ -n "$held" ]; then
    printf 'rcstack: a signal arrived during the replacement; the rollback was completed first\n' >&2
    exit "$held"
  fi
}

# ---------------------------------------------------------------------------- uninstall
# True when a link resolves to the directory $2 or to a path inside it. The link text proves nothing:
# it can climb out with "..", or reach the directory under another name. A dangling link counts by its
# nearest existing parent, unless its missing part contains ".." (DEC-229).
link_resolves_into() {
  local path="$1" dir="$2" hops=0 target physical
  case "$path" in
    /*) ;;
    *) path="$PWD/$path" ;;
  esac
  while [ ! -d "$path" ]; do
    if [ -L "$path" ]; then
      hops=$((hops + 1))
      [ "$hops" -le 40 ] || return 1
      # The trailing dot keeps a line break that ends the name.
      target="$(readlink "$path" && printf .)" || return 1
      target=${target%$'\n.'}
      case "$target" in
        /*) path="$target" ;;
        *) path="${path%/*}/$target" ;;
      esac
    else
      [ "${path##*/}" != ".." ] || return 1
      path="${path%/*}"
      [ -n "$path" ] || path="/"
    fi
  done
  physical="$(cd -P "$path" 2>/dev/null && printf '%s.' "$PWD")" || return 1
  physical="${physical%.}"
  while [ -n "$physical" ]; do
    [ ! "$physical" -ef "$dir" ] || return 0
    physical="${physical%/*}"
  done
  return 1
}

cmd_uninstall() {
  local dry_run=0 purge_profiles=0 purge_runtime=0
  local home_dir="${HOME:-}" rc_home="${RCSTACK_HOME:-}"
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --dry-run) dry_run=1 ;;
      --purge-profiles) purge_profiles=1 ;;
      --purge-runtime) purge_runtime=1 ;;
      --home)
        need_value "$1" "${2-}"
        home_dir="$2"
        shift
        ;;
      --home=*)
        need_value --home "${1#*=}"
        home_dir="${1#*=}"
        ;;
      --rcstack-home)
        need_value "$1" "${2-}"
        rc_home="$2"
        shift
        ;;
      --rcstack-home=*)
        need_value --rcstack-home "${1#*=}"
        rc_home="${1#*=}"
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die "unknown argument for uninstall: $1" ;;
    esac
    shift
  done

  [ -n "$home_dir" ] || die "no home directory: set \$HOME or pass --home <dir>"
  check_no_newlines "$home_dir" "$rc_home"
  [ -n "$rc_home" ] || rc_home="$home_dir/.rcstack"
  rc_home="$(canonical_runtime "$rc_home")" || exit 1
  [ ! -L "$rc_home" ] || die "refusing to uninstall symlinked rcstack home: $rc_home"

  local dist="$rc_home/dist"
  local meta_file="$rc_home/install-meta.json"
  command -v node >/dev/null 2>&1 || die "required command not found: node"
  local m_ver m_commit m_source m_dirty
  IFS=$'\t' read -r m_ver m_commit m_source m_dirty < <(read_installed_meta "$meta_file")
  if [ "$m_ver" = "none" ] || [ "$m_ver" = "symlink" ] || [ "$m_ver" = "invalid" ] || [ "$m_ver" = "unknown" ]; then
    die "$rc_home does not appear to be an rcstack installation (invalid or missing $meta_file); refusing to delete anything"
  fi
  if [ -L "$dist" ] || [ ! -d "$dist" ] || [ ! -f "$dist/bin/rcstack" ] || [ ! -f "$dist/skills/rc-router/SKILL.md" ]; then
    die "$dist does not appear to be an rcstack dist directory; refusing to delete anything"
  fi
  local DO="->"
  if [ "$dry_run" -eq 1 ]; then DO="[dry-run] would"; fi

  say "rcstack uninstall"
  say "  rcstack home:  $rc_home"
  say "  harness home:  $home_dir"

  local removed_links=0 harness skill dest current
  for harness in $HARNESSES; do
    for skill in $SKILLS; do
      dest="$home_dir/$harness/skills/$skill"
      if [ -L "$dest" ]; then
        current="$(readlink "$dest")"
        if link_resolves_into "$dest" "$dist"; then
          say "$DO remove symlink $dest -> $current"
          if [ "$dry_run" -eq 0 ]; then rm -f "$dest"; fi
          removed_links=$((removed_links + 1))
        else
          say "  skip $dest (points outside $dist: $current)"
        fi
      elif [ -e "$dest" ]; then
        say "  skip $dest (not a symbolic link)"
      fi
    done
  done

  local cli_dest="$home_dir/.local/bin/rcstack"
  if [ -L "$cli_dest" ]; then
    current="$(readlink "$cli_dest")"
    if link_resolves_into "$cli_dest" "$dist"; then
      say "$DO remove symlink $cli_dest -> $current"
      if [ "$dry_run" -eq 0 ]; then rm -f "$cli_dest"; fi
      removed_links=$((removed_links + 1))
    else
      say "  skip $cli_dest (points outside $dist: $current)"
    fi
  elif [ -e "$cli_dest" ]; then
    say "  skip $cli_dest (not a symbolic link)"
  fi

  if [ -d "$dist" ] && [ ! -L "$dist" ]; then
    say "$DO remove $dist"
    if [ "$dry_run" -eq 0 ]; then
      chmod -R u+w "$dist" 2>/dev/null || true
      rm -rf "$dist"
    fi
  fi

  local meta_file="$rc_home/install-meta.json"
  if [ -f "$meta_file" ] && [ ! -L "$meta_file" ]; then
    say "$DO remove $meta_file"
    if [ "$dry_run" -eq 0 ]; then rm -f "$meta_file"; fi
  fi

  if [ -d "$rc_home/profiles" ] && [ ! -L "$rc_home/profiles" ]; then
    if [ "$purge_profiles" -eq 1 ]; then
      say "$DO purge $rc_home/profiles"
      if [ "$dry_run" -eq 0 ]; then rm -rf "$rc_home/profiles"; fi
    else
      say "  preserve $rc_home/profiles (pass --purge-profiles to remove)"
    fi
  fi

  if [ -d "$rc_home/runtime" ] && [ ! -L "$rc_home/runtime" ]; then
    if [ "$purge_runtime" -eq 1 ]; then
      say "$DO purge $rc_home/runtime"
      if [ "$dry_run" -eq 0 ]; then rm -rf "$rc_home/runtime"; fi
    else
      say "  preserve $rc_home/runtime (pass --purge-runtime to remove)"
    fi
  fi

  if [ "$dry_run" -eq 1 ]; then
    say "rcstack uninstall: dry run complete ($removed_links symlink(s) planned); nothing changed"
  else
    say "rcstack uninstall: complete ($removed_links symlink(s) removed)"
  fi
}

main() {
  if [ "$#" -eq 0 ]; then
    usage
    exit 0
  fi
  local subcmd="$1"
  shift
  case "$subcmd" in
    verify) cmd_wrapper verify.mjs "$@" ;;
    state) cmd_wrapper rc-state.mjs "$@" ;;
    receipt) cmd_wrapper rc-receipt.mjs "$@" ;;
    log) cmd_wrapper rc-log.mjs "$@" ;;
    status) cmd_status "$@" ;;
    doctor) cmd_doctor "$@" ;;
    profile) cmd_profile "$@" ;;
    route | who-reviews | stats | gate) cmd_rc_cli "$subcmd" "$@" ;;
    rollback) cmd_rollback "$@" ;;
    uninstall) cmd_uninstall "$@" ;;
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
