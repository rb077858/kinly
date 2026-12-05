<#
.SYNOPSIS
  Kinly USB enrollment with Google's official adb tool (fallback when the browser can't reach the device).

.DESCRIPTION
  Checks Android's Device Owner prerequisites, installs the Kinly child app, makes it the Device Owner and
  sends your one-time enrollment code. Nothing is changed if a check fails. Accounts are never removed
  by this script: remove them yourself in Settings > Accounts.

  Before running:
    1. Remove every account from the device (Settings > Accounts).
    2. Settings > About phone > tap "Build number" 7 times; Developer options > USB debugging ON.
    3. Connect the device and approve "Allow USB debugging?".
    4. Get Platform-Tools: https://developer.android.com/tools/releases/platform-tools

.PARAMETER Code
  The 12-character one-time enrollment code from the Kinly website or Kinly Parent app.

.PARAMETER Apk
  Optional local APK. Default: downloads https://reembir.com/kinly/downloads/kinly-child.apk

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File kinly-provision.ps1 -Code ABCDEFGHJKMN
#>
param(
    [Parameter(Mandatory = $true)][string]$Code,
    [string]$Apk
)

$ErrorActionPreference = 'Stop'
$Package = 'com.reembir.kinly.child'
$Admin = "$Package/.admin.KinlyAdminReceiver"
$Code = ($Code.ToUpper() -replace '[^ABCDEFGHJKMNPQRSTUVWXYZ23456789]', '')
if ($Code.Length -ne 12) { throw "The enrollment code must be 12 letters/digits (e.g. ABCD-EFGH-JKMN)." }

function Find-Adb {
    $c = @(
        (Get-Command adb -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source),
        (Join-Path $PSScriptRoot 'platform-tools\adb.exe'),
        "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe",
        "$env:ANDROID_HOME\platform-tools\adb.exe",
        "C:\Sdk\platform-tools\adb.exe"
    ) | Where-Object { $_ -and (Test-Path $_) }
    if (-not $c) { throw "adb.exe not found. Download Platform-Tools, unzip it next to this script (platform-tools folder) or add it to PATH." }
    return @($c)[0]
}
$adb = Find-Adb
function Sh([string]$cmd) { (& $adb shell $cmd) -join "`n" }

# --- One authorized device -------------------------------------------------------------------
$lines = (& $adb devices) -split "`n" | Select-Object -Skip 1 | Where-Object { $_.Trim() }
if ($lines -match "unauthorized") { throw "Approve 'Allow USB debugging?' on the device, then run again." }
$ready = @($lines | Where-Object { $_ -match "\sdevice$" })
if ($ready.Count -eq 0) { throw "No device found. Check the cable and that USB debugging is on." }
if ($ready.Count -gt 1) { throw "More than one device is connected. Connect one at a time." }

$model = (Sh "getprop ro.product.model").Trim()
$sdk = [int](Sh "getprop ro.build.version.sdk").Trim()
Write-Host "Device: $model (Android API $sdk)"
if ($sdk -lt 24) { throw "Kinly needs Android 7.0 (API 24) or newer." }

# --- Checks (read-only) ------------------------------------------------------------------------
$dp = Sh "dumpsys device_policy"
$alreadyOwner = $dp -match "Device Owner:[\s\S]*?$([regex]::Escape($Package))"
if (-not $alreadyOwner) {
    if ($dp -match "Device Owner:[\s\S]*?ComponentInfo\{([^/}]+)") {
        throw "Another management app ($($Matches[1])) already manages this device. Remove it with that app or a factory reset."
    }
    $acc = Sh "dumpsys account"
    if ($acc -match "Accounts:\s*([1-9]\d*)") {
        throw "The device has $($Matches[1]) account(s). Remove them in Settings > Accounts, then run again. (This script never removes accounts.)"
    }
    $users = ((Sh "pm list users") -split "`n" | Where-Object { $_ -match "UserInfo\{" }).Count
    if ($users -gt 1) { throw "The device has $users users/profiles (guest, second space, work profile). Remove the extra ones." }

    # --- Install ---------------------------------------------------------------------------------
    if (-not $Apk) {
        $Apk = Join-Path ([IO.Path]::GetTempPath()) "kinly-child.apk"
        Write-Host "Downloading Kinly..."
        Invoke-WebRequest -UseBasicParsing "https://reembir.com/kinly/downloads/kinly-child.apk" -OutFile $Apk
    }
    Write-Host "Installing..."
    $out = (& $adb install -r -g $Apk) -join "`n"
    if ($out -notmatch "Success") { throw "Install failed: $out" }

    # --- Device Owner ----------------------------------------------------------------------------
    Write-Host "Making Kinly the device owner..."
    $out = Sh "dpm set-device-owner $Admin"
    if ($out -notmatch "Success") { throw "Android refused: $out" }
} else {
    Write-Host "Kinly is already the device owner."
}

# --- Enrollment code -------------------------------------------------------------------------
Sh "am start -n $Package/.ui.MainActivity" | Out-Null
$out = Sh "am broadcast -f 0x20 -n $Package/.enroll.AdbEnrollReceiver --es kinly_enroll_code $Code"
if ($out -notmatch "Broadcast completed") { throw "The Kinly app didn't receive the code: $out" }
Write-Host "Done. The device connects to your family as soon as it has internet." -ForegroundColor Green
Write-Host "Then turn off USB debugging (or use 'Block developer options' in Kinly Parent)."
