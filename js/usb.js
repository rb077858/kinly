// USB enrollment over WebUSB, using Tango (ya-webadb, MIT) bundled in vendor/tango.js.
// The browser talks the ADB protocol directly to the device's ADB interface. It can only do what
// `adb shell` can do: install an app, run `dpm set-device-owner`, send a broadcast. It cannot bypass
// Android's own rules (no accounts, no extra users, setup state), and it never removes accounts.
import { Adb, AdbDaemonTransport, AdbDaemonWebUsbDeviceManager, AdbDaemonWebUsbDevice, AdbWebCredentialStore } from "../vendor/tango.js";
import { CHILD_PACKAGE, ENROLL_EXTRA } from "./provisioning.js?v=5";

const ADMIN = `${CHILD_PACKAGE}/.admin.KinlyAdminReceiver`;
const TMP_APK = "/data/local/tmp/kinly-child.apk";
const AUTH_TIMEOUT = 90e3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** An error with a short machine-readable kind, so the page can offer the right fix. */
const err = (kind, message) => Object.assign(new Error(message), { kind });

export function usbSupport() {
  if (!window.isSecureContext) return { ok: false, why: "This page must be opened over https." };
  if (!("usb" in navigator)) {
    return { ok: false, why: "USB setup needs Google Chrome or Microsoft Edge on a computer (Windows, Mac, Linux or Chromebook)." };
  }
  return { ok: true };
}

/** True when the error means the cable was pulled, the device rebooted or the USB link dropped. */
export function isDisconnect(e) {
  return e?.kind === "disconnected"
    || /disconnect|NetworkError|NotFoundError|transfer(In|Out)|device was|No device selected|closed|InvalidStateError/i.test(`${e?.name || ""} ${e?.message || e}`);
}

export class UsbEnroller {
  constructor(log) {
    this.log = log || (() => {});
    this.adb = null;
    this.device = null;
  }

  /** Shows the browser's USB picker, then waits for "Allow USB debugging?" on the device. */
  async connect(onWaitingForApproval) {
    await this.close();
    const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
    if (!manager) throw err("browser", "This browser can't use USB devices. Use Chrome or Edge.");
    const device = await manager.requestDevice();
    if (!device) throw Object.assign(err("cancelled", "No device was selected."), { cancelled: true });
    let connection;
    try {
      connection = await device.connect();
    } catch (e) {
      if (e instanceof AdbDaemonWebUsbDevice.DeviceBusyError || /busy|claim/i.test(String(e))) {
        throw err("busy", "Another program is using the device (usually Android Studio or adb). Close it, unplug and re-plug the cable, then try again.");
      }
      if (/Access denied|SecurityError/i.test(String(e))) {
        throw err("busy", "The browser couldn't open the device. Close Android Studio and any adb window, unplug and re-plug the cable, then try again.");
      }
      throw err("disconnected", `Couldn't open the device: ${e.message || e}`);
    }
    this.log(`USB connected: ${device.name || device.serial}`);
    onWaitingForApproval?.();

    const auth = AdbDaemonTransport.authenticate({
      serial: device.serial,
      connection,
      credentialStore: new AdbWebCredentialStore("Kinly enrollment"),
    });
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(err("auth", "The device didn't allow the connection. Unlock it, tap “Allow” on the “Allow USB debugging?” message (tick “Always allow”), then try again.")), AUTH_TIMEOUT);
    });
    let transport;
    try {
      transport = await Promise.race([auth, timeout]);
    } catch (e) {
      auth.catch(() => {});
      try { await device.raw?.close(); } catch { /* already closed */ }
      if (e.kind) throw e;
      throw err("disconnected", "The connection to the device dropped while waiting for approval. Unplug and re-plug the cable, then try again.");
    } finally {
      clearTimeout(timer);
    }
    this.adb = new Adb(transport);
    this.device = device;
    this.log("ADB authorized by the device.");
    return this.info();
  }

  async sh(cmd) {
    if (!this.adb) throw err("disconnected", "The device isn't connected.");
    this.log(`$ ${cmd}`);
    let out;
    try {
      out = (await this.adb.subprocess.noneProtocol.spawnWaitText(cmd)).trim();
    } catch (e) {
      this.log(`! ${e.message || e}`);
      throw isDisconnect(e) ? err("disconnected", "The USB connection was lost.") : e;
    }
    if (out) this.log(out.length > 1200 ? out.slice(0, 1200) + "…" : out);
    return out;
  }

  async prop(name) {
    return this.sh(`getprop ${name}`);
  }

  async info() {
    const [model, manufacturer, release, sdk, serial] = await Promise.all([
      this.prop("ro.product.model"), this.prop("ro.product.manufacturer"),
      this.prop("ro.build.version.release"), this.prop("ro.build.version.sdk"), this.prop("ro.serialno"),
    ]);
    const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
    return { model, manufacturer: cap(manufacturer), release, sdk: Number(sdk) || 0, serial: serial || this.device?.serial };
  }

  /** Read-only checks of Android's Device Owner prerequisites. Nothing is changed. */
  async checks() {
    const accounts = await this.sh("dumpsys account");
    const m = accounts.match(/Accounts:\s*(\d+)/);
    const count = m ? Number(m[1]) : 0;
    // Only account *types* are shown (e.g. com.google), never the account names.
    const types = [...new Set([...accounts.matchAll(/Account \{name=[^,]*, type=([^}]+)\}/g)].map((x) => x[1]))];
    const users = (await this.sh("pm list users")).split("\n").filter((l) => l.includes("UserInfo{")).length;
    const dp = await this.sh("dumpsys device_policy");
    let owner = null;
    const ownerSection = dp.split(/Device Owner:/)[1];
    if (ownerSection) {
      const om = ownerSection.match(/ComponentInfo\{([^/}]+)/);
      if (om) owner = om[1];
    }
    const installed = (await this.sh(`pm path ${CHILD_PACKAGE}`)).startsWith("package:");
    return { accounts: count, accountTypes: types, users: users || 1, owner, installed };
  }

  /** Downloads the Kinly child APK from this site, copies it to the device and installs it. */
  async install(apkUrl, onProgress) {
    let lastErr;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await this.copyApk(apkUrl, onProgress);
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        this.log(`Copy attempt ${attempt} failed: ${e.message || e}`);
        if (e.kind === "download" || e.kind === "disconnected" || isDisconnect(e)) break;
        await sleep(1500);
      }
    }
    if (lastErr) throw isDisconnect(lastErr) ? err("disconnected", "The USB connection was lost while copying Kinly.") : lastErr;

    const out = await this.sh(`pm install -r -g ${TMP_APK}`);
    await this.sh(`rm -f ${TMP_APK}`).catch(() => {});
    if (/Success/.test(out)) return { ok: true };
    if (/INSTALL_FAILED_VERSION_DOWNGRADE/.test(out)) return { ok: true, newer: true };
    if (/INSTALL_FAILED_UPDATE_INCOMPATIBLE|INSTALL_FAILED_SHARED_USER_INCOMPATIBLE|signatures do not match/i.test(out)) {
      throw err("incompatible", "An older copy of Kinly that doesn't match this one is installed on the device. It has to be removed first.");
    }
    throw err("install", explainInstall(out));
  }

  async copyApk(apkUrl, onProgress) {
    let res;
    try {
      res = await fetch(apkUrl, { cache: "no-store" });
    } catch {
      throw err("download", "Couldn't download the Kinly app. Check this computer's internet connection and try again.");
    }
    if (!res.ok) throw err("download", `Couldn't download the Kinly app (error ${res.status}). Try again in a minute.`);
    const total = Number(res.headers.get("content-length")) || 0;
    let done = 0;
    const counted = res.body.pipeThrough(new TransformStream({
      transform(chunk, ctl) {
        done += chunk.byteLength;
        if (total) onProgress?.(done / total);
        ctl.enqueue(chunk);
      },
    }));
    const sync = await this.adb.sync();
    try {
      await sync.write({ filename: TMP_APK, file: counted });
    } finally {
      await sync.dispose().catch(() => {});
    }
    this.log(`Copied ${(done / 1048576).toFixed(1)} MB to the device.`);
  }

  /** Removes an old or mismatched Kinly copy (only ever Kinly's own package). */
  async uninstallKinly() {
    let out = await this.sh(`pm uninstall ${CHILD_PACKAGE}`);
    if (/Success/.test(out)) return;
    if (/DEVICE_POLICY_MANAGER/i.test(out)) {
      await this.sh(`dpm remove-active-admin ${ADMIN}`).catch(() => "");
      out = await this.sh(`pm uninstall ${CHILD_PACKAGE}`);
      if (/Success/.test(out)) return;
      throw err("uninstall", "The old Kinly is still a device admin. On the device open Settings › Security › Device admin apps (or search “device admin”), turn Kinly off, then try again.");
    }
    throw err("uninstall", `Couldn't remove the old Kinly: ${out}`);
  }

  /** `dpm set-device-owner`. Returns { ok, message }. */
  async setDeviceOwner() {
    let out = await this.sh(`dpm set-device-owner ${ADMIN}`);
    if (/Unknown admin/i.test(out)) {
      // Right after an install Android sometimes needs a moment to register the admin receiver.
      await sleep(2500);
      out = await this.sh(`dpm set-device-owner ${ADMIN}`);
    }
    if (/Success/i.test(out)) return { ok: true, message: "Done" };
    return { ok: false, message: explainOwner(out), raw: out };
  }

  /** Hands the enrollment code to the Kinly app (receiver protected by android.permission.DUMP). */
  async sendCode(code) {
    await this.sh(`am start -n ${CHILD_PACKAGE}/.ui.MainActivity`).catch(() => "");
    for (let attempt = 1; attempt <= 3; attempt++) {
      const out = await this.sh(`am broadcast -f 0x20 -n ${CHILD_PACKAGE}/.enroll.AdbEnrollReceiver --es ${ENROLL_EXTRA} ${code}`);
      if (/Broadcast completed/.test(out)) return;
      await sleep(2000);
    }
    throw err("code", "The Kinly app on the device didn't pick up the code. Open the Kinly app on the device once, then tap “Try again”.");
  }

  async close() {
    try { await this.adb?.close(); } catch { /* already gone */ }
    this.adb = null;
  }
}

function explainInstall(out) {
  if (/INSTALL_FAILED_USER_RESTRICTED|USER_RESTRICTED/.test(out)) return "The device refused the install. On Xiaomi, Redmi and POCO also turn on “Install via USB” in Developer options, and watch the device screen for an “Allow” prompt.";
  if (/INSTALL_FAILED_INSUFFICIENT_STORAGE/.test(out)) return "The device is out of storage. Free up some space and try again.";
  if (/INSTALL_FAILED_OLDER_SDK/.test(out)) return "This device's Android version is too old for Kinly (it needs Android 7 or newer).";
  if (/INSTALL_FAILED_ABORTED|INSTALL_FAILED_VERIFICATION/.test(out)) return "The device cancelled the install. Watch its screen for a prompt (for example Play Protect) and allow it, then try again.";
  return `The install didn't work: ${out}`;
}

function explainOwner(out) {
  if (/already some accounts|accounts on the device/i.test(out)) {
    return "Android still sees an account on the device. Remove every account in Settings › Accounts (Google, Samsung, Xiaomi and others), then try again. Kinly never removes accounts for you.";
  }
  if (/several users|already.*users|multiple users/i.test(out)) {
    return "The device has more than one user (guest, Second space, work profile or Dual apps). Remove the extra ones and try again.";
  }
  if (/device owner is already set|already has a device owner|already set/i.test(out)) {
    return "Another management app already controls this device. Remove it with that app, or factory-reset the device and use the QR code.";
  }
  if (/already provisioned/i.test(out)) {
    return "Android doesn't allow USB setup on this device in its current state. Factory-reset it and use the QR code instead.";
  }
  if (/Unknown admin|not found/i.test(out)) return "The Kinly app didn't install correctly. Tap “Try again”.";
  if (/SecurityException/.test(out)) return "This device's maker blocks this step over USB. Factory-reset it and use the QR code instead.";
  return `Android refused: ${out}`;
}
