# Kinly · enrollment website

Served by GitHub Pages at **https://reembir.com/kinly/**. Parents sign in with Google, add children, and enroll Android devices:

- **USB** from Chrome/Edge (WebUSB, Tango/ya-webadb bundled in `vendor/tango.js`, MIT)
- **QR code** at device setup (Android Enterprise provisioning)
- **Helper script** fallback with Google's adb: `tools/kinly-provision.ps1`, `tools/kinly-provision.sh`

`downloads/kinly-child.apk` is the signed child app that QR and USB enrollment install. `js/firebase-config.js` is the public web config of Firebase project `reembir-b-b65b76`; access is enforced by the `kn_*` Firestore rules kept in rb077858/b.

The Android apps and the source of this site live in the local Kinly project (`C:\Projects\kinly`, synced here with `tools/sync-web.ps1`).
