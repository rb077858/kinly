// Android Enterprise QR provisioning payload. Must match core/.../Provisioning.java.
// Format: the JSON form of the android.app.extra.PROVISIONING_* extras read by the setup wizard's QR reader.
export const CHILD_PACKAGE = "com.reembir.kinly.child";
export const ADMIN_COMPONENT = `${CHILD_PACKAGE}/com.reembir.kinly.child.admin.KinlyAdminReceiver`;
export const APK_URL = "https://reembir.com/kinly/downloads/kinly-child.apk";
// URL-safe Base64 (no padding) SHA-256 of the release signing certificate (not of the APK, so updates keep working).
export const SIGNATURE_CHECKSUM = "BiX7O2S6hBypAvycUNSwqZA2VG8YwF8xprlk94XxnfM";
export const ENROLL_EXTRA = "kinly_enroll_code";

export function qrPayload(code, wifi = {}) {
  const o = {
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": ADMIN_COMPONENT,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": APK_URL,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": SIGNATURE_CHECKSUM,
    "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
    "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": false,
  };
  if (wifi.ssid) {
    o["android.app.extra.PROVISIONING_WIFI_SSID"] = wifi.ssid;
    if (wifi.password) {
      o["android.app.extra.PROVISIONING_WIFI_PASSWORD"] = wifi.password;
      o["android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE"] = "WPA";
    } else {
      o["android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE"] = "NONE";
    }
  }
  o["android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE"] = { [ENROLL_EXTRA]: code };
  return JSON.stringify(o);
}

export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newCode() {
  const a = new Uint32Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join("");
}
export const pretty = (c) => `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`;
