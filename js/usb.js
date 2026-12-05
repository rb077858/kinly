// USB enrollment over WebUSB, using Tango (ya-webadb, MIT) bundled in vendor/tango.js.
// The browser talks the ADB protocol directly to the device's ADB interface. It can only do what
// `adb shell` can do: install an app, run `dpm set-device-owner`, send a broadcast. It cannot bypass
// Android's own rules (no accounts, no extra users, setup state), and it never removes accounts.
import { Adb, AdbDaemonTransport, AdbDaemonWebUsbDeviceManager, AdbDaemonWebUsbDevice, AdbWebCredentialStore } from "../vendor/tango.js";
import { CHILD_PACKAGE, ENROLL_EXTRA } from "./provisioning.js";

const ADMIN = `${CHILD_PACKAGE}/.admin.KinlyAdminReceiver`;
const TMP_APK = "/data/local/tmp/kinly-child.apk";

export function usbSupport() {
  if (!window.isSecureContext) return { ok: false, why: "This page must be opened over https." };
  if (!("usb" in navigator)) {
    return { ok: false, why: "This browser can't talk to USB devices. Use Google Chrome or Microsoft Edge on a Windows, Mac, Linux or ChromeOS computer." };
  }
  return { ok: true };
}

export class UsbEnroller {
  constructor(log) {
    this.log = log || (() => {});
    this.adb = null;
    this.device = null;
  }

  /** Shows the browser's USB picker, then the "Allow USB debugging?" prompt on the device. */
  async connect(onWaitingForApproval) {
    const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
    if (!manager) throw new Error("WebUSB is not available in this browser.");
    const device = await manager.requestDevice();
    if (!device) throw Object.assign(new Error("No device was selected."), { cancelled: true });
    let connection;
    try {
      connection = await device.connect();
    } catch (e) {
      if (e instanceof AdbDaemonWebUsbDevice.DeviceBusyError) {
        throw new Error("The device is in use by another program (usually Android Studio or the adb tool). Close it, or run \"adb kill-server\", then try again.");
      }
      if (String(e).includes("Access denied") || String(e).includes("SecurityError")) {
        throw new Error("The browser wasn't allowed to open the device. On Windows, make sure no other ADB program is running; on Linux, check udev permissions.");
      }
      throw e;
    }
    this.log(`USB connected: ${device.name || device.serial}`);
    onWaitingForApproval?.();
    const transport = await AdbDaemonTransport.authenticate({
      serial: device.serial,
      connection,
      credentialStore: new AdbWebCredentialStore("Kinly enrollment"),
    });
    this.adb = new Adb(transport);
    this.device = device;
    this.log("ADB authorized by the device.");
    return this.info();
  }

  async sh(cmd) {
    if (!this.adb) throw new Error("Not connected.");
    this.log(`$ ${cmd}`);
    const out = (await this.adb.subprocess.noneProtocol.spawnWaitText(cmd)).trim();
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
    const res = await fetch(apkUrl, { cache: "no-store" });
    if (!res.ok) throw new Error(`Couldn't download the Kinly app (${res.status}).`);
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
      await sync.dispose();
    }
    this.log(`Copied ${(done / 1048576).toFixed(1)} MB to the device.`);
    const out = await this.sh(`pm install -r -g ${TMP_APK}`);
    await this.sh(`rm -f ${TMP_APK}`);
    if (!/Success/.test(out)) throw new Error(explainInstall(out));
  }

  /** `dpm set-device-owner`. Returns { ok, message }. */
  async setDeviceOwner() {
    const out = await this.sh(`dpm set-device-owner ${ADMIN}`);
    if (/Success/i.test(out)) return { ok: true, message: "Kinly is now the device owner." };
    return { ok: false, message: explainOwner(out), raw: out };
  }

  /** Hands the enrollment code to the Kinly app (receiver protected by android.permission.DUMP). */
  async sendCode(code) {
    await this.sh(`am start -n ${CHILD_PACKAGE}/.ui.MainActivity`);
    const out = await this.sh(`am broadcast -f 0x20 -n ${CHILD_PACKAGE}/.enroll.AdbEnrollReceiver --es ${ENROLL_EXTRA} ${code}`);
    if (!/Broadcast completed/.test(out)) throw new Error("The Kinly app didn't receive the enrollment code.");
  }

  async close() {
    try { await this.adb?.close(); } catch { /* already gone */ }
    this.adb = null;
  }
}

function explainInstall(out) {
  if (/INSTALL_FAILED_UPDATE_INCOMPATIBLE/.test(out)) return "Another copy of Kinly signed with a different key is installed. Uninstall it first.";
  if (/INSTALL_FAILED_USER_RESTRICTED|USER_RESTRICTED/.test(out)) return "The device refused the install. On Xiaomi/Redmi/POCO, also turn on \"Install via USB\" (and \"USB debugging (Security settings)\") in Developer options.";
  if (/INSTALL_FAILED_INSUFFICIENT_STORAGE/.test(out)) return "The device is out of storage.";
  if (/INSTALL_FAILED_OLDER_SDK/.test(out)) return "This device's Android version is too old for Kinly (needs Android 7 or newer).";
  return `Install failed: ${out}`;
}

function explainOwner(out) {
  if (/already some accounts|accounts on the device/i.test(out)) {
    return "Android won't make an app device owner while the device has accounts. Remove every account in Settings › Accounts (Google, Samsung, Xiaomi, WhatsApp backups etc.), then try again. Kinly never removes accounts for you.";
  }
  if (/several users|already.*users|multiple users/i.test(out)) {
    return "The device has more than one user (guest, second space, work profile or a \"Dual apps\"/\"Second space\" feature). Remove the extra users or profiles and try again.";
  }
  if (/device owner is already set|already has a device owner|already set/i.test(out)) {
    return "This device already has a device owner (another management app). It has to be removed by that app, or by a factory reset.";
  }
  if (/already provisioned/i.test(out)) {
    return "Android considers this device already set up in a way that blocks USB enrollment. Use the QR method after a factory reset.";
  }
  if (/Unknown admin|not found/i.test(out)) return "The Kinly app isn't installed correctly. Go back one step and install it again.";
  if (/SecurityException/.test(out)) return "The device's manufacturer blocks this command over USB. Use the QR method after a factory reset.";
  return `Android refused: ${out}`;
}
