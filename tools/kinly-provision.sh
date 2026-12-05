#!/usr/bin/env bash
# Kinly USB enrollment with Google's official adb tool (fallback when the browser can't reach the device).
# Checks Device Owner prerequisites, installs Kinly, makes it Device Owner, sends the one-time code.
# Changes nothing if a check fails. Never removes accounts: do that yourself in Settings > Accounts.
#
# Usage: bash kinly-provision.sh ABCDEFGHJKMN [path/to/kinly-child.apk]
set -euo pipefail

PKG=com.reembir.kinly.child
ADMIN=$PKG/.admin.KinlyAdminReceiver
CODE=$(echo "${1:-}" | tr '[:lower:]' '[:upper:]' | tr -cd 'ABCDEFGHJKMNPQRSTUVWXYZ23456789')
APK=${2:-}
[ ${#CODE} -eq 12 ] || { echo "Usage: $0 <12-character enrollment code> [apk]"; exit 1; }

ADB=$(command -v adb || true)
[ -n "$ADB" ] || { [ -x "./platform-tools/adb" ] && ADB=./platform-tools/adb; }
[ -n "$ADB" ] || { echo "adb not found. Install Platform-Tools: https://developer.android.com/tools/releases/platform-tools"; exit 1; }
sh_() { "$ADB" shell "$@" | tr -d '\r'; }

devs=$("$ADB" devices | tail -n +2 | grep -v '^$' || true)
echo "$devs" | grep -q unauthorized && { echo "Approve 'Allow USB debugging?' on the device, then run again."; exit 1; }
n=$(echo "$devs" | grep -c $'\tdevice$' || true)
[ "$n" -eq 1 ] || { echo "Connect exactly one device with USB debugging on (found $n)."; exit 1; }

SDK=$(sh_ getprop ro.build.version.sdk)
echo "Device: $(sh_ getprop ro.product.model) (Android API $SDK)"
[ "$SDK" -ge 24 ] || { echo "Kinly needs Android 7.0 or newer."; exit 1; }

DP=$(sh_ dumpsys device_policy)
if echo "$DP" | grep -A5 "Device Owner:" | grep -q "$PKG"; then
  echo "Kinly is already the device owner."
else
  if echo "$DP" | grep -A5 "Device Owner:" | grep -q "ComponentInfo"; then
    echo "Another management app already manages this device."; exit 1
  fi
  ACC=$(sh_ dumpsys account | sed -n 's/.*Accounts: *\([0-9]*\).*/\1/p' | head -1)
  [ "${ACC:-0}" -eq 0 ] || { echo "The device has $ACC account(s). Remove them in Settings > Accounts and run again."; exit 1; }
  USERS=$(sh_ pm list users | grep -c "UserInfo{" || true)
  [ "$USERS" -le 1 ] || { echo "The device has $USERS users/profiles. Remove the extra ones."; exit 1; }

  if [ -z "$APK" ]; then
    APK=$(mktemp -t kinly-XXXX).apk
    echo "Downloading Kinly..."
    curl -fsSL https://reembir.com/kinly/downloads/kinly-child.apk -o "$APK"
  fi
  echo "Installing..."
  "$ADB" install -r -g "$APK" | grep -q Success || { echo "Install failed."; exit 1; }
  echo "Making Kinly the device owner..."
  OUT=$(sh_ dpm set-device-owner "$ADMIN")
  echo "$OUT" | grep -q Success || { echo "Android refused: $OUT"; exit 1; }
fi

sh_ am start -n "$PKG/.ui.MainActivity" >/dev/null
OUT=$(sh_ am broadcast -f 0x20 -n "$PKG/.enroll.AdbEnrollReceiver" --es kinly_enroll_code "$CODE")
echo "$OUT" | grep -q "Broadcast completed" || { echo "The Kinly app didn't receive the code: $OUT"; exit 1; }
echo "Done. The device joins your family as soon as it has internet. Then turn off USB debugging."
