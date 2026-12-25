#!/usr/bin/env bash
# Fails when repository content leaks identifiers. This repo is (or will be)
# public, so it must contain only generic placeholders (example.com etc.).
#
# Generic checks (always run, also in CI):
#   - private/internal IPv4 addresses (RFC1918, CGNAT, link-local)
#   - *.local / *.internal hostnames
#   - email addresses other than @example.com / noreply
# Private check (CI uses a repo secret; locally an untracked file):
#   - every pattern in an UNTRACKED deny-list file, one case-insensitive
#     extended regex per line ('#' comments and blank lines ignored).
#     Location: $IDENTIFIERS_DENYLIST, else ./.identifiers-denylist
#     (gitignored). The deny-list itself must never be committed.
#     A malformed pattern fails the check. The other patterns still run.
# A scan that grep cannot finish also fails the check.
#
# Output policy: matches are reported as file:line only. Neither the pattern
# nor the matched text is ever printed, so CI logs cannot leak identifiers.
#
# The deny-list also runs over the file names and paths of the scanned files.
#
# Usage: check-identifiers.sh [--all] [--require-denylist] [--denylist-only] [FILE...]
#   --all               scan every tracked + untracked-unignored file
#   --require-denylist  fail if no deny-list, or no pattern in it, is found (default: warn)
#   --denylist-only     run only the deny-list check. Use it for built bundles, which
#                       carry third-party code that the generic checks would flag.
# A line containing the marker "identifiers-allow" is exempt from the generic
# checks (use sparingly, e.g. in documentation of the rules themselves).
set -uo pipefail

root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
cd "$root" || exit 2

all=0
require=0
generic=1
files=()
for arg in "$@"; do
  case "$arg" in
    --all) all=1 ;;
    --require-denylist) require=1 ;;
    --denylist-only) generic=0 ;;
    *) files+=("$arg") ;;
  esac
done

if [ "$all" = 1 ]; then
  mapfile -d '' -t files < <(git ls-files -z -co --exclude-standard)
fi
if [ "${#files[@]}" -eq 0 ]; then
  if [ "$require" = 1 ]; then
    echo "identifier-check: no files to scan" >&2
    exit 1
  fi
  exit 0
fi

# Never scan the deny-list itself.
scan=()
for f in "${files[@]}"; do
  [ -f "$f" ] || continue
  case "$f" in
    .identifiers-denylist | */.identifiers-denylist) continue ;;
  esac
  scan+=("$f")
done
if [ "${#scan[@]}" -eq 0 ]; then
  if [ "$require" = 1 ]; then
    echo "identifier-check: no files to scan" >&2
    exit 1
  fi
  exit 0
fi

fail=0
report() { # label, grep output (reduced to file:line, never content), status of the scan
  if [ -n "$2" ]; then
    printf 'identifier-check: %s\n%s\n\n' "$1" "$(printf '%s\n' "$2" | cut -d: -f1,2 | sort -u)" >&2
    fail=1
  fi
  if [ "$3" != 0 ]; then
    printf 'identifier-check: the scan did not finish (grep exit status %s): %s\n\n' "$3" "$1" >&2
    fail=1
  fi
}

# grep exits with 0 (match), 1 (no match) or more (error). Returns the first error, else 0.
scan_status() { # "${PIPESTATUS[@]}"
  local s
  for s in "$@"; do [ "$s" -le 1 ] || return "$s"; done
}

is_lockfile() {
  case "$1" in
    *package-lock.json | *yarn.lock | *pnpm-lock.yaml | *Cargo.lock | *poetry.lock | *uv.lock | *composer.lock | *Gemfile.lock | *go.sum) return 0 ;;
    *) return 1 ;;
  esac
}

is_text_file() {
  case "$1" in
    *.js | *.mjs | *.cjs | *.json | *.html | *.css | *.map | *.txt | *.md | *.yml | *.yaml | *.sh | *.ts | *.tsx) return 0 ;;
    *) return 1 ;;
  esac
}

text_scan=()
other_scan=()
lock_scan=()
nonlock_text_scan=()
nonlock_other_scan=()
for f in "${scan[@]}"; do
  if is_text_file "$f"; then
    text_scan+=("$f")
  else
    other_scan+=("$f")
  fi
  if is_lockfile "$f"; then
    lock_scan+=("$f")
  elif is_text_file "$f"; then
    nonlock_text_scan+=("$f")
  else
    nonlock_other_scan+=("$f")
  fi
done

allow='identifiers-allow'

ip_re='(?<![0-9.])(10\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|192\.168\.[0-9]{1,3}\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]{1,3}\.[0-9]{1,3}|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}|169\.254\.[0-9]{1,3}\.[0-9]{1,3})(?![0-9])'
host_re='(?<![A-Za-z0-9_$.-])[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.(local|internal|lan|home\.arpa)(?![A-Za-z0-9_-])'
mail_re='[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}'

if [ "$generic" = 1 ]; then
  out=''
  st=0
  if [ "${#text_scan[@]}" -gt 0 ]; then
    part=$(grep -HanP --color=never "$ip_re" -- "${text_scan[@]}" 2>/dev/null | grep -av "$allow"; scan_status "${PIPESTATUS[@]}")
    s=$?; [ "$st" -le 1 ] && [ "$s" -gt 1 ] && st=$s
    [ -n "$part" ] && out+="${out:+$'\n'}$part"
  fi
  if [ "${#other_scan[@]}" -gt 0 ]; then
    part=$(grep -HInP --color=never "$ip_re" -- "${other_scan[@]}" 2>/dev/null | grep -v "$allow"; scan_status "${PIPESTATUS[@]}")
    s=$?; [ "$st" -le 1 ] && [ "$s" -gt 1 ] && st=$s
    [ -n "$part" ] && out+="${out:+$'\n'}$part"
  fi
  report "private/internal IP address" "$out" "$st"

  out=''
  st=0
  if [ "${#text_scan[@]}" -gt 0 ]; then
    part=$(grep -HanP --color=never "$host_re" -- "${text_scan[@]}" 2>/dev/null | grep -av "$allow"; scan_status "${PIPESTATUS[@]}")
    s=$?; [ "$st" -le 1 ] && [ "$s" -gt 1 ] && st=$s
    [ -n "$part" ] && out+="${out:+$'\n'}$part"
  fi
  if [ "${#other_scan[@]}" -gt 0 ]; then
    part=$(grep -HInP --color=never "$host_re" -- "${other_scan[@]}" 2>/dev/null | grep -v "$allow"; scan_status "${PIPESTATUS[@]}")
    s=$?; [ "$st" -le 1 ] && [ "$s" -gt 1 ] && st=$s
    [ -n "$part" ] && out+="${out:+$'\n'}$part"
  fi
  report "internal hostname (*.local / *.internal)" "$out" "$st"

  # Lock files carry third-party package author emails; skip them for this check.
  out=''
  st=0
  if [ "${#nonlock_text_scan[@]}" -gt 0 ]; then
    part=$(grep -HanoP --color=never "$mail_re" -- "${nonlock_text_scan[@]}" 2>/dev/null \
      | grep -av "$allow" \
      | grep -aviE '@example\.(com|org|net)$|noreply|no-reply|^[^:]+:[0-9]+:git@github\.com$'; scan_status "${PIPESTATUS[@]}")
    s=$?; [ "$st" -le 1 ] && [ "$s" -gt 1 ] && st=$s
    [ -n "$part" ] && out+="${out:+$'\n'}$part"
  fi
  if [ "${#nonlock_other_scan[@]}" -gt 0 ]; then
    part=$(grep -HInoP --color=never "$mail_re" -- "${nonlock_other_scan[@]}" 2>/dev/null \
      | grep -v "$allow" \
      | grep -viE '@example\.(com|org|net)$|noreply|no-reply|^[^:]+:[0-9]+:git@github\.com$'; scan_status "${PIPESTATUS[@]}")
    s=$?; [ "$st" -le 1 ] && [ "$s" -gt 1 ] && st=$s
    [ -n "$part" ] && out+="${out:+$'\n'}$part"
  fi
  report "email address (only @example.com or noreply allowed)" "$out" "$st"
fi

denylist="${IDENTIFIERS_DENYLIST:-$root/.identifiers-denylist}"
if [ -f "$denylist" ]; then
  # One malformed pattern makes grep reject the whole list, so test each pattern on its own.
  comment='^[[:space:]]*(#|$)'
  lines=()
  mapfile -t lines <"$denylist" || fail=1 # bash prints why it cannot read the file.
  patterns=()
  for i in "${!lines[@]}"; do
    pattern=${lines[i]%$'\r'} # A CR from a CRLF line end would never match.
    [[ $pattern =~ $comment ]] && continue
    grep -iE -f - /dev/null <<<"$pattern" 2>/dev/null
    if [ $? -gt 1 ]; then
      echo "identifier-check: deny-list line $((i + 1)) is not a valid extended regular expression" >&2
      fail=1
    else
      patterns+=("$pattern")
    fi
  done
  if [ "${#patterns[@]}" -gt 0 ]; then
    out=''
    st=0
    if [ "${#nonlock_text_scan[@]}" -gt 0 ]; then
      part=$(grep -HaniE -f <(printf '%s\n' "${patterns[@]}") --color=never -- "${nonlock_text_scan[@]}" 2>/dev/null | cut -d: -f1,2; scan_status "${PIPESTATUS[@]}")
      s=$?; [ "$st" -le 1 ] && [ "$s" -gt 1 ] && st=$s
      [ -n "$part" ] && out+="${out:+$'\n'}$part"
    fi
    if [ "${#nonlock_other_scan[@]}" -gt 0 ]; then
      part=$(grep -HIniE -f <(printf '%s\n' "${patterns[@]}") --color=never -- "${nonlock_other_scan[@]}" 2>/dev/null | cut -d: -f1,2; scan_status "${PIPESTATUS[@]}")
      s=$?; [ "$st" -le 1 ] && [ "$s" -gt 1 ] && st=$s
      [ -n "$part" ] && out+="${out:+$'\n'}$part"
    fi
    if [ "${#lock_scan[@]}" -gt 0 ]; then
      part=$(grep -HaniE -f <(printf '%s\n' "${patterns[@]}") --color=never -- "${lock_scan[@]}" 2>/dev/null | grep -av '"integrity"' | cut -d: -f1,2; scan_status "${PIPESTATUS[@]}")
      s=$?; [ "$st" -le 1 ] && [ "$s" -gt 1 ] && st=$s
      [ -n "$part" ] && out+="${out:+$'\n'}$part"
    fi
    report "deny-listed identifier" "$out" "$st"
    out=$(printf '%s\0' "${scan[@]}" | grep -ziE -f <(printf '%s\n' "${patterns[@]}") 2>/dev/null | tr '\0' '\n' | sed 's/$/:0/'; scan_status "${PIPESTATUS[@]}")
    report "deny-listed identifier in a file name" "$out" $?
  elif [ "$require" = 1 ]; then
    echo "identifier-check: the deny-list has no valid pattern" >&2
    fail=1
  fi
else
  msg="identifier-check: no deny-list at $denylist (private check skipped)"
  if [ "$require" = 1 ]; then
    echo "$msg" >&2
    fail=1
  else
    echo "$msg" >&2
  fi
fi

if [ "$fail" != 0 ]; then
  echo "identifier-check: FAILED. Use generic placeholders (example.com, 192.0.2.x is NOT private and is fine)." >&2
  exit 1
fi
exit 0
