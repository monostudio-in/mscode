#!/usr/bin/env bash
# Audits all prebuilt native .so libraries under app/src/main/jniLibs for
# Android 15+ 16KB ELF PT_LOAD page alignment (p_align >= 0x4000 on 64-bit ABIs).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
JNILIBS_DIR="${1:-$SCRIPT_DIR/../app/src/main/jniLibs}"

if ! command -v readelf >/dev/null 2>&1; then
  echo "[ERROR] readelf not found. Install binutils or Android NDK llvm-readelf." >&2
  exit 2
fi

FAIL_COUNT=0
PASS_COUNT=0
SKIP_COUNT=0

echo "Auditing 64-bit prebuilt .so PT_LOAD alignment in: $JNILIBS_DIR"
echo "----------------------------------------------------------------"

while IFS= read -r -d '' sofile; do
  rel="${sofile#$JNILIBS_DIR/}"
  abi="${rel%%/*}"
  # 16KB page requirement applies to 64-bit ABIs (arm64-v8a, x86_64)
  if [[ "$abi" != "arm64-v8a" && "$abi" != "x86_64" ]]; then
    SKIP_COUNT=$((SKIP_COUNT + 1))
    continue
  fi

  # Skip 32-bit compatibility loader embedded inside arm64-v8a
  base="$(basename "$sofile")"
  if [[ "$base" == *32.so ]]; then
    echo "[SKIP-32BIT] $rel"
    SKIP_COUNT=$((SKIP_COUNT + 1))
    continue
  fi

  aligns="$(readelf -lW "$sofile" | awk '/^[[:space:]]*LOAD/{print $NF}')"
  bad=0
  min_align=""
  for a in $aligns; do
    dec=$((a))
    if [[ -z "$min_align" ]] || (( dec < $((min_align)) )); then
      min_align="$a"
    fi
    if (( dec < 16384 )); then
      bad=1
    fi
  done

  if (( bad == 1 )); then
    echo "[FAIL 4KB]   $rel (min PT_LOAD align=$min_align; requires >= 0x4000)"
    FAIL_COUNT=$((FAIL_COUNT + 1))
  else
    echo "[PASS 16KB+] $rel (min PT_LOAD align=${min_align:-none})"
    PASS_COUNT=$((PASS_COUNT + 1))
  fi
done < <(find "$JNILIBS_DIR" -type f -name '*.so' -print0 | sort -z)

echo "----------------------------------------------------------------"
echo "Summary: PASS=$PASS_COUNT  FAIL=$FAIL_COUNT  SKIP=$SKIP_COUNT"
if (( FAIL_COUNT > 0 )); then
  echo "Action required: rebuild flagged .so binaries with -Wl,-z,max-page-size=16384"
  exit 1
fi
