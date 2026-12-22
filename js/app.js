// Kinly enrollment portal: Google sign-in, family overview, device enrollment (USB / QR / helper), history.
import { app, db, SDK } from "./firebase-config.js";
import { qrPayload, newCode, pretty } from "./provisioning.js?v=5";
import { usbSupport, isDisconnect } from "./usb.js?v=5";

const A = await import(`${SDK}/firebase-auth.js`);
const F = await import(`${SDK}/firebase-firestore.js`);
const auth = A.getAuth(app);
// Local testing against the Firebase emulators: http://localhost:<port>/kinly/?emu=1 (never on the real site).
if (new URLSearchParams(location.search).has("emu") && ["localhost", "127.0.0.1"].includes(location.hostname)) {
  A.connectAuthEmulator(auth, "http://127.0.0.1:9199", { disableWarnings: true });
  F.connectFirestoreEmulator(db, "127.0.0.1", 8085);
}

const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ANDROID = { 24: "7", 25: "7.1", 26: "8", 27: "8.1", 28: "9", 29: "10", 30: "11", 31: "12", 32: "12L", 33: "13", 34: "14", 35: "15", 36: "16" };
const COLORS = ["#6366F1", "#EC4899", "#F59E0B", "#10B981", "#3B82F6", "#8B5CF6", "#EF4444", "#14B8A6"];
const CODE_TTL = 24 * 3600e3;

let user = null;
let family = null;
let children = new Map();
let devices = [];
let policyV = new Map();
let kids = new Map();
let unsubs = [];

function toast(msg, ms = 3500) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

const fam = () => F.doc(db, "kn_families", user.uid);
const col = (name) => F.collection(db, "kn_families", user.uid, name);

// ------------------------------------------------------------------ auth

A.onAuthStateChanged(auth, async (u) => {
  unsubs.forEach((f) => f());
  unsubs = [];
  user = u;
  $("#nav").classList.toggle("hidden", !u);
  $("#me").classList.toggle("hidden", !u);
  if (!u) {
    family = null;
    renderLanding();
    return;
  }
  $("#meImg").src = u.photoURL || "icon.svg";
  $("#meName").textContent = u.displayName || u.email;
  try {
    await ensureFamily();
  } catch (e) {
    view.innerHTML = `<div class="card pad mt2"><h2>Couldn't open your family</h2><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  listen();
  route();
});

$("#signOut").onclick = () => A.signOut(auth);

async function signIn() {
  try {
    await A.signInWithPopup(auth, new A.GoogleAuthProvider());
  } catch (e) {
    if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") toast(e.message);
  }
}

async function ensureFamily() {
  const s = await F.getDoc(fam());
  if (s.exists()) return;
  const last = (user.displayName || "").trim().split(" ").pop();
  await F.setDoc(fam(), {
    parents: [user.uid], owner: user.uid,
    name: last ? `The ${last} family` : "My family",
    createdAt: F.serverTimestamp(),
  });
}

function listen() {
  unsubs.push(F.onSnapshot(fam(), (s) => { family = s.data(); rerender(); }));
  unsubs.push(F.onSnapshot(F.query(col("children"), F.orderBy("name")), (q) => {
    children = new Map(q.docs.map((d) => [d.id, d.data()]));
    rerender();
  }));
  unsubs.push(F.onSnapshot(F.query(col("devices"), F.orderBy("name")), (q) => {
    devices = q.docs.map((d) => ({ id: d.id, ...d.data() }));
    rerender();
  }));
  unsubs.push(F.onSnapshot(col("policies"), (q) => {
    policyV = new Map(q.docs.map((d) => [d.id, d.data().v || 0]));
    rerender();
  }));
  unsubs.push(F.onSnapshot(col("kidsMode"), (q) => {
    kids = new Map(q.docs.map((d) => [d.id, d.data()]));
    rerender();
  }));
}

// Only re-render pages that show live family data (never interrupt the wizard).
function rerender() {
  const r = currentRoute();
  if (r === "home") renderHome();
  // Step 1 of the wizard lists the children, which may arrive after the page opened.
  if (r === "enroll" && wiz && wiz.step === 1) {
    const name = $("#devName");
    if (name) wiz.name = name.value.trim();
    if (!wiz.touchedShared) wiz.shared = children.size === 0;
    renderEnroll();
  }
}

// ------------------------------------------------------------------ routing

const currentRoute = () => (location.hash.replace(/^#\/?/, "").split("/")[0] || "home");
window.addEventListener("hashchange", route);

function route() {
  const r = currentRoute();
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === r));
  if (r === "help") return renderHelp();
  if (!user) return renderLanding();
  if (r !== "enroll") wizardCleanup();
  if (r === "enroll") return renderEnroll();
  if (r === "history") return renderHistory();
  return renderHome();
}

// ------------------------------------------------------------------ landing

function renderLanding() {
  if (currentRoute() === "help") return renderHelp();
  view.innerHTML = `
  <section class="hero">
    <svg class="hero-art" viewBox="0 0 108 108"><path fill="#fff" d="M54 29 75 36.5v16C75 66 66 75.5 54 80 42 75.5 33 66 33 52.5v-16Z"/></svg>
    <div class="eyebrow" style="color:#fff;opacity:.8">Kinly for families</div>
    <h1 class="mt">Set up your children's phones<br>and tablets in minutes.</h1>
    <p class="mt">Connect a device to this computer with a USB cable, or scan a QR code while setting up a new device. Then choose what each child can use from the Kinly Parent app.</p>
    <div class="row mt2">
      <button class="btn big google-btn" id="signin"><img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" alt="">Sign in with Google</button>
      <a class="btn big ghost" href="#/help">How it works</a>
    </div>
  </section>
  <section class="grid g3 mt2">
    <div class="card pad feature"><div class="icon">🔌</div><h3 class="mt">USB from this computer</h3><p class="muted">Chrome or Edge talks to the device directly. No software to install for most devices.</p></div>
    <div class="card pad feature"><div class="icon">📷</div><h3 class="mt">QR code at setup</h3><p class="muted">For a new or reset device: tap the welcome screen 6 times and scan. Android installs Kinly by itself.</p></div>
    <div class="card pad feature"><div class="icon">🧸</div><h3 class="mt">Kids Mode</h3><p class="muted">A simple, colorful home screen with only the apps and buttons you choose.</p></div>
  </section>
  <section class="card pad mt2">
    <h3>Private by design</h3>
    <p class="muted">Kinly uses Android's official Device Owner management. It reports the device model, Android version, battery and the names of home-screen apps. Location is shared only if you turn it on for a device in the Kinly Parent app. It never reads messages, chats, photos, passwords or browsing.</p>
  </section>`;
  $("#signin").onclick = signIn;
}

// ------------------------------------------------------------------ home

function deviceStatus(d) {
  const st = d.state || {};
  const last = d.lastSeen?.toMillis?.() || 0;
  const online = last && Date.now() - last < 35 * 60e3;
  const want = policyV.get(d.id) || 0;
  const failures = Object.keys(st.failures || {}).length;
  if (!st.deviceOwner) return { cls: "warn", text: "Setup incomplete: Kinly isn't the device owner" };
  if (!last) return { cls: "", text: "Waiting for first sync" };
  if (!online) return { cls: "", text: `Last seen ${ago(last)}` };
  if (want > (st.appliedV || 0)) return { cls: "pend", text: "Applying your latest changes…" };
  if (failures) return { cls: "warn", text: `${failures} control(s) need attention` };
  return { cls: "ok", text: `Online · up to date` };
}

function ago(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

function whoText(d) {
  const names = [];
  if (d.shared) names.push("Shared");
  (d.childIds || []).forEach((id) => children.get(id) && names.push(children.get(id).name));
  return names.length ? names.join(", ") : "Not assigned";
}

function renderHome() {
  if (!family) return;
  const online = devices.filter((d) => Date.now() - (d.lastSeen?.toMillis?.() || 0) < 35 * 60e3).length;
  const attention = devices.filter((d) => ["warn"].includes(deviceStatus(d).cls)).length;
  view.innerHTML = `
  <div class="family-head">
    <div>
      <div class="eyebrow">Your family</div>
      <h1 style="font-size:34px" class="mt">${esc(family.name)} <button class="btn ghost small" id="rename" title="Rename">Rename</button></h1>
    </div>
    <div class="stats">
      <div class="card stat"><b>${devices.length}</b><span class="muted small">Devices</span></div>
      <div class="card stat"><b>${online}</b><span class="muted small">Online</span></div>
      <div class="card stat"><b>${attention}</b><span class="muted small">Attention</span></div>
    </div>
  </div>

  <section class="card pad mt2">
    <div class="row" style="justify-content:space-between">
      <h3>Children</h3>
      <form id="addChild" class="row" style="flex-wrap:nowrap">
        <input type="text" id="childName" placeholder="Child's name" maxlength="40" style="width:200px">
        <button class="btn soft" type="submit">Add</button>
      </form>
    </div>
    <div class="chips mt">${[...children.entries()].map(([id, c]) => `
      <span class="chip"><span class="dot" style="background:${esc(c.color || COLORS[0])}">${esc((c.name || "?")[0])}</span>${esc(c.name)}
      <span class="muted small">${devices.filter((d) => (d.childIds || []).includes(id)).length} devices</span></span>`).join("") || `<span class="muted">Add your children so you can assign devices to them.</span>`}
    </div>
  </section>

  <div class="row mt2" style="justify-content:space-between">
    <h2>Devices</h2>
    <a class="btn" href="#/enroll">+ Add device</a>
  </div>
  ${devices.length ? `<div class="grid g2 mt">${devices.map((d) => {
    const s = deviceStatus(d);
    const k = kids.get(d.id);
    const info = d.info || {};
    return `<div class="card device">
      <div class="ic">${info.tablet ? "💻" : "📱"}</div>
      <div style="min-width:0">
        <h3>${esc(d.name)}</h3>
        <div class="muted small">${esc(whoText(d))} · ${esc(info.model || "Android")}${info.sdk ? ` · Android ${esc(ANDROID[info.sdk] || info.release || info.sdk)}` : ""}</div>
        <div class="st"><span class="sdot ${s.cls}"></span>${esc(s.text)}</div>
        <div class="row mt" style="gap:6px">
          ${d.state?.deviceOwner ? `<span class="tag ok">Device owner</span>` : `<span class="tag warn">Not device owner</span>`}
          ${k?.enabled ? `<span class="tag">🧸 Kids Mode</span>` : ""}
          ${typeof d.state?.battery === "number" && d.state.battery >= 0 ? `<span class="tag">🔋 ${d.state.battery}%</span>` : ""}
        </div>
      </div>
    </div>`;
  }).join("")}</div>
  <p class="muted small mt">Choose apps, restrictions and Kids Mode for each device in the Kinly Parent app on your phone.</p>`
  : `<div class="card empty mt"><div class="big">📱</div><h3 class="mt">No devices yet</h3><p class="muted">Add your first phone or tablet. It takes about 5 minutes.</p><a class="btn mt" href="#/enroll">Add a device</a></div>`}`;

  $("#rename").onclick = async () => {
    const n = prompt("Family name", family.name);
    if (n && n.trim()) await F.updateDoc(fam(), { name: n.trim().slice(0, 60) }).catch((e) => toast(e.message));
  };
  $("#addChild").onsubmit = async (e) => {
    e.preventDefault();
    const name = $("#childName").value.trim();
    if (!name) return;
    await F.addDoc(col("children"), { name: name.slice(0, 40), color: COLORS[children.size % COLORS.length], createdAt: F.serverTimestamp() })
      .catch((er) => toast(er.message));
  };
}

// ------------------------------------------------------------------ enrollment wizard
// Three steps: choose (who uses it + new or in use) → set up (USB, QR or helper script) → done.

let wiz = null;
const WAIT_HELP_MS = 3 * 60e3;
const CHILD_PKG = "com.reembir.kinly.child";

function wizardCleanup() {
  if (!wiz) return;
  wiz.unsubCode?.();
  clearTimeout(wiz.waitTimer);
  wiz.usb?.close();
  wiz = null;
}

/** Turns Firebase and network errors into something a parent can act on. */
function friendly(e) {
  const code = e?.code || "";
  if (code === "permission-denied" || code === "unauthenticated") return "Your sign-in has expired. Sign out, sign in again, then try again.";
  if (code === "unavailable" || !navigator.onLine) return "This computer seems to be offline. Check the internet connection and try again.";
  return e?.message || String(e);
}

function renderEnroll() {
  if (!wiz) wiz = { step: 1, childIds: new Set(), shared: children.size === 0, name: "", method: usbSupport().ok ? "usb" : "qr", wifi: {} };
  const labels = ["Choose", "Set up", "Done"];
  const stepsHtml = `<div class="steps">${labels.map((l, i) => `<span class="${i + 1 === wiz.step ? "on" : i + 1 < wiz.step ? "done" : ""}"><i>${i + 1 < wiz.step ? "✓" : i + 1}</i>${l}</span>`).join("")}</div>`;
  view.innerHTML = `<div class="mt2"><div class="eyebrow">Add a device</div></div>${stepsHtml}<div id="wizBody"></div>`;
  const body = $("#wizBody");
  if (wiz.step === 1) return stepChoose(body);
  if (wiz.step === 2) return wiz.method === "usb" ? stepUsb(body) : wiz.method === "qr" ? stepQr(body) : stepScript(body);
  return stepDone(body);
}

function stepChoose(body) {
  const usb = usbSupport();
  if (!usb.ok && wiz.method === "usb") wiz.method = "qr";
  body.innerHTML = `
  <div class="card pad">
    <h2>Who will use this device?</h2>
    <p class="muted">Pick one or more children, or mark it as a shared family device. You can change this later.</p>
    <div class="chips mt" id="who">
      ${[...children.entries()].map(([id, c]) => `<span class="chip ${wiz.childIds.has(id) ? "on" : ""}" data-id="${esc(id)}"><span class="dot" style="background:${esc(c.color || COLORS[0])}">${esc((c.name || "?")[0])}</span>${esc(c.name)}</span>`).join("")}
      <span class="chip ${wiz.shared ? "on" : ""}" data-id="__shared">👨‍👩‍👧 Shared family device</span>
    </div>
    ${children.size ? "" : `<p class="small muted mt">No children yet. <a href="#/">Add them on the family page</a>, or continue with a shared device.</p>`}
    <div class="mt" style="max-width:420px">
      <label class="field" for="devName">Device name (optional)</label>
      <input type="text" id="devName" maxlength="60" placeholder="e.g. Noa's tablet" value="${esc(wiz.name)}">
    </div>

    <h2 class="mt3">Is the device new, or already in use?</h2>
    <div class="grid g2 mt" id="methods">
      <button class="method ${wiz.method === "usb" ? "on" : ""}" data-m="usb" ${usb.ok ? "" : "disabled"}>
        ${usb.ok ? `<span class="tag ok badge">Nothing is erased</span>` : ""}
        <div class="emoji">🔌</div><h3 class="mt">Already in use</h3>
        <p class="muted small">Connect it to this computer with a USB cable. Its apps, photos and files stay.</p>
        ${usb.ok ? "" : `<p class="small" style="color:var(--err)">${esc(usb.why)}</p>`}
      </button>
      <button class="method ${wiz.method === "qr" ? "on" : ""}" data-m="qr">
        <div class="emoji">📷</div><h3 class="mt">New or factory-reset</h3>
        <p class="muted small">Scan a QR code on its first welcome screen. No cable needed.</p>
      </button>
    </div>
    <p class="small muted mt">USB doesn't work on your computer? <a href="#" id="useScript">Use the helper script instead</a>.</p>
    <div class="row mt2"><button class="btn big" id="next">Continue</button></div>
  </div>`;
  $("#who").onclick = (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    const id = chip.dataset.id;
    if (id === "__shared") { wiz.shared = !wiz.shared; wiz.touchedShared = true; }
    else wiz.childIds.has(id) ? wiz.childIds.delete(id) : wiz.childIds.add(id);
    chip.classList.toggle("on");
  };
  body.querySelectorAll(".method").forEach((b) => (b.onclick = () => {
    wiz.method = b.dataset.m;
    body.querySelectorAll(".method").forEach((x) => x.classList.toggle("on", x === b));
  }));
  const go = (method) => {
    if (!wiz.shared && !wiz.childIds.size) return toast("Choose a child, or mark it as a shared family device.");
    if (method) wiz.method = method;
    wiz.name = $("#devName").value.trim();
    dropStaleCode();
    wiz.step = 2;
    renderEnroll();
  };
  $("#next").onclick = () => go();
  $("#useScript").onclick = (e) => { e.preventDefault(); go("script"); };
}

/** A code already made for different choices (child, name, method) is cancelled so the device lands in the right place. */
function dropStaleCode() {
  const key = JSON.stringify([[...wiz.childIds].sort(), wiz.shared, wiz.name, wiz.method]);
  if (wiz.code && wiz.codeKey !== key) {
    F.updateDoc(F.doc(db, "kn_enroll", wiz.code), { revoked: true }).catch(() => {});
    wiz.unsubCode?.();
    wiz.code = null;
    wiz.unsubCode = null;
  }
  wiz.codeKey = key;
}

const backToChoose = () => {
  wiz.usbState = null;
  wiz.usb?.close();
  wiz.usb = null;
  clearTimeout(wiz.waitTimer);
  wiz.waitHelp = false;
  wiz.step = 1;
  renderEnroll();
};

/** Creates the single-use enrollment code once per wizard and watches for the device to claim it. */
async function ensureCode() {
  if (wiz.code) return wiz.code;
  const code = newCode();
  await F.setDoc(F.doc(db, "kn_enroll", code), {
    fid: user.uid, childIds: [...wiz.childIds], shared: wiz.shared, deviceName: wiz.name,
    method: wiz.method, used: false, createdBy: user.uid, createdAt: F.serverTimestamp(),
    exp: F.Timestamp.fromMillis(Date.now() + CODE_TTL),
  });
  wiz.code = code;
  wiz.unsubCode = F.onSnapshot(F.doc(db, "kn_enroll", code), (s) => {
    const d = s.data();
    if (d?.used && wiz && wiz.code === code && wiz.step === 2) {
      wiz.enrolledDid = d.usedBy;
      wiz.enrolledModel = d.deviceModel;
      wiz.step = 3;
      clearTimeout(wiz.waitTimer);
      wiz.usb?.close();
      renderEnroll();
    }
  }, () => { /* a listener error only means we stop noticing; the device still joins */ });
  return code;
}

/** After a few minutes of waiting, shows what usually helps (and optionally a button to resend the code). */
function armWaitHelp(resend) {
  clearTimeout(wiz.waitTimer);
  const my = wiz;
  wiz.waitTimer = setTimeout(() => {
    if (wiz !== my || wiz.step !== 2) return;
    wiz.waitHelp = true;
    showWaitHelp(resend);
  }, WAIT_HELP_MS);
}

function showWaitHelp(resend) {
  const el = $("#waitHelp");
  if (!el || !wiz?.waitHelp) return;
  el.innerHTML = `<div class="note warn mt"><b>Still waiting for the device.</b>
    <ul style="margin:8px 0 0 18px;padding:0">
      <li>Make sure the device is connected to Wi-Fi and has internet.</li>
      <li>Unlock it and open the <b>Kinly</b> app once.</li>
      <li>Check that the device's date and time are correct.</li>
    </ul>
    ${resend ? `<div class="row mt"><button class="btn soft small" id="resend">Send the code again</button></div>` : ""}</div>`;
  if (resend) $("#resend").onclick = async () => {
    $("#resend").disabled = true;
    try { await resend(); toast("Code sent again."); } catch (e) { toast(friendly(e), 8000); }
    if ($("#resend")) $("#resend").disabled = false;
  };
}

// ---------- USB ----------

const USB_ROWS = [
  ["check", "Check the device"],
  ["install", "Install Kinly"],
  ["owner", "Let Kinly manage the device"],
  ["code", "Connect to your family"],
];

function stepUsb(body) {
  const u = (wiz.usbState ||= { stage: "prepare", log: [], rows: {} });
  u.addLog ||= (line) => {
    u.log.push(line);
    const el = $("#log");
    if (el) { el.textContent = u.log.join("\n"); el.scrollTop = el.scrollHeight; }
  };
  if (u.stage === "prepare") return usbPrepare(body, u);

  const info = u.info || {};
  body.innerHTML = `<div class="card pad">
    <h2>Setting up Kinly</h2>
    <div class="devbox mt"><div class="ic">📱</div><div><h3>${esc(info.manufacturer)} ${esc(info.model)}</h3>
      <div class="muted small">Android ${esc(info.release)}</div></div>
      <div class="spacer"></div><span class="tag ok">Connected</span></div>
    <p class="muted small mt">Keep the cable plugged in and the device unlocked until this finishes.</p>
    <div class="mt">${USB_ROWS.map(([id, title], i) => {
      const r = u.rows[id] || { cls: "", text: "Waiting" };
      const n = r.cls === "ok" ? "✓" : r.cls === "bad" ? "!" : i + 1;
      return `<div class="check ${r.cls}" id="c-${id}"><span class="n">${n}</span><div><b>${esc(title)}</b><div class="muted small" id="t-${id}">${esc(r.text)}</div></div></div>`;
    }).join("")}</div>
    <div id="usbMsg"></div>
    <div id="waitHelp"></div>
    <details class="mt"><summary class="muted small">Technical details</summary><pre class="log" id="log"></pre></details>
  </div>`;
  $("#log").textContent = u.log.join("\n");
  if (u.msg) showUsbMsg(u, u.msg);
  showWaitHelp(u.resend);
  if (!u.running && !u.msg && !u.waiting) runUsb(u);
}

function usbPrepare(body, u) {
  body.innerHTML = `
  <div class="card pad">
    <h2>Get the device ready</h2>
    <p class="muted">Four quick things on the device. Android requires them before an app can manage a device.</p>
    <div class="mt">
      <div class="check"><span class="n">1</span><div><b>Remove all accounts</b><br><span class="muted small">Settings › Accounts (or Passwords &amp; accounts) › remove Google, Samsung and any others. Nothing is lost: it all comes back when you sign in again afterwards.</span></div></div>
      <div class="check"><span class="n">2</span><div><b>Turn on Developer options</b><br><span class="muted small">Settings › About phone › tap <b>Build number</b> 7 times. On Xiaomi tap <b>MIUI / HyperOS version</b>.</span></div></div>
      <div class="check"><span class="n">3</span><div><b>Turn on USB debugging</b><br><span class="muted small">Settings › System › Developer options › <b>USB debugging</b>. Xiaomi, Redmi and POCO also need <b>Install via USB</b>.</span></div></div>
      <div class="check"><span class="n">4</span><div><b>Plug it into this computer</b><br><span class="muted small">Use a data cable (not charge-only) and unlock the device. Close Android Studio if it's open.</span></div></div>
    </div>
    <label class="tick mt"><input type="checkbox" id="ack" ${u.acked ? "checked" : ""}> The accounts are removed, and I understand Kinly will manage this device until I release it from the Kinly Parent app.</label>
    <div class="row mt2"><button class="btn line" id="back">Back</button><button class="btn big" id="connect" ${u.acked ? "" : "disabled"}>Connect device</button></div>
    <div id="connErr"></div>
    <p class="small muted mt">Next, the browser asks which device to use, and the device asks <b>“Allow USB debugging?”</b>: tick <b>Always allow</b> and tap <b>Allow</b>.
      Device not in the list? Switch the USB mode to <b>File transfer</b> on the device, or <a href="#" id="toScript">use the helper script</a>.</p>
  </div>`;
  $("#ack").onchange = (e) => { u.acked = e.target.checked; $("#connect").disabled = !u.acked; };
  $("#back").onclick = backToChoose;
  $("#toScript").onclick = (e) => { e.preventDefault(); wiz.method = "script"; dropStaleCode(); wiz.usbState = null; renderEnroll(); };
  $("#connect").onclick = async () => {
    const btn = $("#connect");
    btn.disabled = true;
    btn.textContent = "Connecting…";
    $("#connErr").innerHTML = "";
    try {
      const { UsbEnroller } = await import("./usb.js?v=5");
      wiz.usb ||= new UsbEnroller((l) => u.addLog(l));
      u.info = await wiz.usb.connect(() => {
        btn.textContent = "Tap “Allow” on the device…";
      });
      u.stage = "work";
      u.rows = {};
      u.msg = null;
      renderEnroll();
    } catch (e) {
      if (!$("#connect")) return;
      btn.disabled = false;
      btn.textContent = "Connect device";
      if (!e.cancelled) $("#connErr").innerHTML = `<div class="note err mt">${esc(e.message)}</div>`;
    }
  };
}

function setRow(u, id, cls, text) {
  u.rows[id] = { cls, text };
  const row = $(`#c-${id}`);
  if (!row) return;
  row.className = `check ${cls}`;
  const i = USB_ROWS.findIndex((r) => r[0] === id);
  row.querySelector(".n").textContent = cls === "ok" ? "✓" : cls === "bad" ? "!" : i + 1;
  $(`#t-${id}`).textContent = text;
}

/** Shows a message under the progress rows. msg = { cls, html, actions: [{ label, primary, run }] } */
function showUsbMsg(u, msg) {
  u.msg = msg;
  const el = $("#usbMsg");
  if (!el) return;
  el.innerHTML = `<div class="note ${msg.cls || "err"} mt">${msg.html}</div>
    <div class="row mt">${(msg.actions || []).map((a, i) => `<button class="btn ${a.primary ? "" : "line"}" data-a="${i}">${esc(a.label)}</button>`).join("")}</div>`;
  el.querySelectorAll("button[data-a]").forEach((b) => (b.onclick = () => {
    const a = msg.actions[Number(b.dataset.a)];
    u.msg = null;
    el.innerHTML = "";
    a.run();
  }));
}

const reconnect = (u) => () => {
  wiz.usb?.close();
  u.stage = "prepare";
  u.rows = {};
  u.msg = null;
  u.waiting = false;
  renderEnroll();
};

async function runUsb(u) {
  const my = wiz;
  const alive = () => wiz === my && wiz.step === 2 && wiz.usbState === u;
  const retry = () => runUsb(u);
  const useQr = { label: "Use a QR code instead", run: () => { wiz.method = "qr"; dropStaleCode(); wiz.usbState = null; wiz.usb?.close(); renderEnroll(); } };
  const stop = (id, e, extra = []) => {
    u.running = false;
    if (!alive()) return;
    setRow(u, id, "bad", "Didn't work");
    if (isDisconnect(e)) {
      return showUsbMsg(u, { html: "<b>The device disconnected.</b> Check the cable, unlock the device and connect again.", actions: [{ label: "Connect again", primary: true, run: reconnect(u) }] });
    }
    showUsbMsg(u, { html: esc(e.message || e), actions: [{ label: "Try again", primary: true, run: retry }, ...extra] });
  };
  u.running = true;
  u.waiting = false;
  USB_ROWS.forEach(([id]) => { if (u.rows[id]?.cls !== "ok") setRow(u, id, "", "Waiting"); });

  // 1. Android's rules for a managed device. Read-only.
  setRow(u, "check", "run", "Looking at the device…");
  let c;
  try { c = await wiz.usb.checks(); } catch (e) { return stop("check", e); }
  if (!alive()) return;
  const problems = [];
  if (u.info.sdk && u.info.sdk < 24) problems.push(["Android is too old", "Kinly needs Android 7.0 or newer."]);
  if (c.owner && c.owner !== CHILD_PKG) problems.push(["Another management app controls this device", `It is managed by ${esc(c.owner)}. Remove it with that app, or factory-reset the device and use a QR code.`]);
  if (c.owner !== CHILD_PKG) {
    if (c.accounts > 0) problems.push([`${c.accounts} account${c.accounts > 1 ? "s are" : " is"} still on the device`, `Open Settings › Accounts and remove ${c.accountTypes.length ? `these: ${c.accountTypes.map(accountName).map(esc).join(", ")}` : "every account"}. They come back when you sign in again afterwards.`]);
    if (c.users > 1) problems.push(["The device has extra users", "Remove the guest user, Second space, work profile or Dual apps in Settings, so only one user is left."]);
  }
  if (problems.length) {
    u.running = false;
    setRow(u, "check", "bad", "Needs a quick fix");
    return showUsbMsg(u, {
      cls: "warn",
      html: `<b>Fix ${problems.length > 1 ? "these" : "this"} on the device, then tap “Check again”.</b> Nothing has been changed yet.
        <ul style="margin:8px 0 0 18px;padding:0">${problems.map(([t, f]) => `<li><b>${t}.</b> ${f}</li>`).join("")}</ul>`,
      actions: [{ label: "Check again", primary: true, run: retry }],
    });
  }
  const already = c.owner === CHILD_PKG;
  setRow(u, "check", "ok", already ? "Kinly already manages this device" : "Ready");

  // 2. Install (or update) the Kinly app.
  if (already) {
    setRow(u, "install", "ok", "Already installed");
  } else if (u.rows.install?.cls !== "ok") {
    setRow(u, "install", "run", "Downloading…");
    try {
      const r = await wiz.usb.install(new URL("downloads/kinly-child.apk", location.href).href,
        (p) => alive() && setRow(u, "install", "run", `Copying to the device… ${Math.round(p * 100)}%`));
      setRow(u, "install", "ok", r.newer ? "A newer Kinly is already installed" : "Installed");
    } catch (e) {
      if (e.kind === "incompatible") {
        u.running = false;
        setRow(u, "install", "bad", "An old Kinly is in the way");
        const removeOld = {
          label: "Remove the old Kinly",
          primary: true,
          run: async () => {
            setRow(u, "install", "run", "Removing the old Kinly…");
            try { await wiz.usb.uninstallKinly(); } catch (er) { return stop("install", er); }
            retry();
          },
        };
        return showUsbMsg(u, { cls: "warn", html: `${esc(e.message)} Only the Kinly app is removed; nothing else on the device changes.`, actions: [removeOld] });
      }
      return stop("install", e);
    }
  }
  if (!alive()) return;

  // 3. Device owner.
  if (already) {
    setRow(u, "owner", "ok", "Already done");
  } else if (u.rows.owner?.cls !== "ok") {
    setRow(u, "owner", "run", "Asking Android…");
    let r;
    try { r = await wiz.usb.setDeviceOwner(); } catch (e) { return stop("owner", e); }
    if (!r.ok) {
      u.rows.install = null; // after fixing the device, a retry reinstalls cleanly
      return stop("owner", new Error(r.message), [useQr]);
    }
    setRow(u, "owner", "ok", "Done");
  }
  if (!alive()) return;

  // 4. Hand over the one-time code; the device signs in to the family by itself.
  setRow(u, "code", "run", "Sending a one-time code…");
  let code;
  try { code = await ensureCode(); } catch (e) { return stop("code", new Error(friendly(e))); }
  try { await wiz.usb.sendCode(code); } catch (e) { return stop("code", e); }
  if (!alive()) return;
  u.running = false;
  u.waiting = true;
  setRow(u, "code", "run", "Waiting for the device to connect to your family… (it needs Wi-Fi)");
  u.resend = () => wiz.usb.sendCode(code);
  armWaitHelp(u.resend);
}

function accountName(type) {
  const known = { "com.google": "Google", "com.osp.app.signin": "Samsung", "com.xiaomi": "Xiaomi", "com.whatsapp": "WhatsApp", "com.microsoft.workaccount": "Microsoft", "com.huawei.hwid": "Huawei" };
  return known[type] || type;
}

// ---------- QR ----------

let qrLib = null;
async function loadQr() {
  if (qrLib) return qrLib;
  await new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "vendor/qrcode.js";
    s.onload = res;
    s.onerror = () => rej(new Error("Couldn't load the QR code maker. Check the internet connection and reload the page."));
    document.head.appendChild(s);
  });
  qrLib = window.qrcode;
  return qrLib;
}

function drawQr(canvas, text) {
  const qr = qrLib(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount(), scale = 10, margin = 3;
  canvas.width = canvas.height = (n + margin * 2) * scale;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (qr.isDark(r, c)) ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
  }
}

async function stepQr(body) {
  body.innerHTML = `<div class="card pad"><div class="spin"></div></div>`;
  let code;
  try {
    [code] = await Promise.all([ensureCode(), loadQr()]);
  } catch (e) {
    body.innerHTML = `<div class="card pad"><div class="note err">${esc(friendly(e))}</div><div class="row mt"><button class="btn" id="retry">Try again</button><button class="btn line" id="back">Back</button></div></div>`;
    $("#retry").onclick = () => renderEnroll();
    $("#back").onclick = backToChoose;
    return;
  }
  if (!wiz || wiz.step !== 2 || wiz.method !== "qr") return;
  body.innerHTML = `
  <div class="grid g2">
    <div class="card pad">
      <h2>Scan this with the device</h2>
      <div class="qrbox mt"><canvas id="qr" aria-label="Setup QR code"></canvas></div>
      <p class="muted small mt" style="text-align:center">Works once · valid for 24 hours</p>
      <div class="note mt" id="wait"><span class="spin" style="width:16px;height:16px;display:inline-block;vertical-align:-3px;border-width:2px"></span>&nbsp; This page moves on by itself when the device is ready.</div>
      <div class="row mt noprint"><button class="btn line" id="back">Back</button><button class="btn line" id="print">Print</button></div>
    </div>
    <div class="card pad noprint">
      <h3>On the device</h3>
      <ol class="howto">
        <li>Switch it on. If it's not new, <b>factory-reset</b> it first (Settings › System › Reset options › Erase all data). <span class="muted">This erases everything on it.</span></li>
        <li>On the first <b>welcome screen</b>, tap the same empty spot <b>6 times</b>. A camera opens.</li>
        <li>Point it at the QR code on the left.</li>
        <li>Connect to Wi-Fi if asked, then follow the screens. Android installs Kinly by itself.</li>
        <li>Skip adding a Google account for now. You can add one when setup is done.</li>
      </ol>
      <details class="mt">
        <summary><b>Add Wi-Fi to the QR code</b> <span class="muted small">(optional)</span></summary>
        <p class="muted small">The device then connects by itself during setup. The password is only put in the picture, never saved.</p>
        <div class="grid g2 mt"><div><label class="field" for="ssid">Wi-Fi name</label><input type="text" id="ssid" autocomplete="off" value="${esc(wiz.wifi.ssid || "")}"></div>
        <div><label class="field" for="pass">Password</label><input type="password" id="pass" autocomplete="off" value="${esc(wiz.wifi.password || "")}"></div></div>
      </details>
      <details class="mt">
        <summary><b>Something went wrong?</b></summary>
        <ul class="small" style="margin:8px 0 0 18px;padding:0">
          <li><b>6 taps do nothing:</b> the device isn't on the very first screen, or its maker turned this off. Reset it again, or use USB instead.</li>
          <li><b>It asks for the previous Google account:</b> that's Android's theft protection after a reset. Sign in with that account, or use the device's original owner.</li>
          <li><b>“Can't set up device” or “App not allowed”:</b> some newer Android versions block this. Finish setup normally, then add the device with USB.</li>
          <li><b>Download failed:</b> check the Wi-Fi, then scan again.</li>
        </ul>
      </details>
    </div>
  </div>`;
  const redraw = () => drawQr($("#qr"), qrPayload(code, wiz.wifi));
  redraw();
  $("#ssid").oninput = (e) => { wiz.wifi.ssid = e.target.value.trim(); redraw(); };
  $("#pass").oninput = (e) => { wiz.wifi.password = e.target.value; redraw(); };
  $("#print").onclick = () => print();
  $("#back").onclick = backToChoose;
}

// ---------- helper script ----------

async function stepScript(body) {
  body.innerHTML = `<div class="card pad"><div class="spin"></div></div>`;
  let code;
  try { code = await ensureCode(); } catch (e) {
    body.innerHTML = `<div class="card pad"><div class="note err">${esc(friendly(e))}</div><div class="row mt"><button class="btn" id="retry">Try again</button><button class="btn line" id="back">Back</button></div></div>`;
    $("#retry").onclick = () => renderEnroll();
    $("#back").onclick = backToChoose;
    return;
  }
  if (!wiz || wiz.step !== 2 || wiz.method !== "script") return;
  body.innerHTML = `
  <div class="card pad">
    <h2>Set up with the helper script</h2>
    <p class="muted">For computers where the browser can't reach the device. Get the device ready the same way as for USB: remove all accounts, turn on USB debugging and plug it in.</p>
    <ol class="howto mt">
      <li>Download Google's <a href="https://developer.android.com/tools/releases/platform-tools" target="_blank" rel="noopener">Platform-Tools</a> and unzip it.</li>
      <li>Download the helper into the same folder: <a href="tools/kinly-provision.ps1" download>Windows</a> · <a href="tools/kinly-provision.sh" download>Mac / Linux</a></li>
      <li>Open a terminal in that folder and run:</li>
    </ol>
    <pre class="log">powershell -ExecutionPolicy Bypass -File kinly-provision.ps1 -Code ${code}</pre>
    <pre class="log mt">bash kinly-provision.sh ${code}</pre>
    <p class="muted small mt">The script checks the device first and changes nothing if something isn't ready.</p>
    <div class="note mt" id="wait"><span class="spin" style="width:16px;height:16px;display:inline-block;vertical-align:-3px;border-width:2px"></span>&nbsp; Waiting for the device… The code <b>${pretty(code)}</b> works once, for 24 hours.</div>
    <div id="waitHelp"></div>
    <div class="row mt"><button class="btn line" id="back">Back</button></div>
  </div>`;
  $("#back").onclick = backToChoose;
  armWaitHelp(null);
}

// ---------- done ----------

function stepDone(body) {
  const d = devices.find((x) => x.id === wiz.enrolledDid);
  body.innerHTML = `
  <div class="card pad" style="text-align:center">
    <div style="font-size:56px">🎉</div>
    <h2 class="mt">${esc(wiz.enrolledModel || d?.info?.model || "The device")} joined ${esc(family?.name || "your family")}</h2>
    <p class="muted">${d ? `${esc(d.name)} · ${esc(whoText(d))}` : "It shows up in your family in a moment."}</p>
    <div class="note ok mt" style="text-align:left">
      <b>Next steps</b>
      <ul style="margin:8px 0 0 18px;padding:0">
        <li>Open the <b>Kinly Parent</b> app to choose apps, restrictions and Kids Mode for this device.</li>
        <li>${wiz.method === "qr" ? "You can now add a Google account on the device if your child needs one." : "Unplug the cable and turn off USB debugging on the device. You can sign in to your accounts again now."}</li>
      </ul>
    </div>
    <div class="row mt2" style="justify-content:center"><a class="btn" href="#/">Back to family</a><button class="btn line" id="another">Add another device</button></div>
  </div>`;
  $("#another").onclick = () => { wizardCleanup(); renderEnroll(); };
}

// ------------------------------------------------------------------ history

async function renderHistory() {
  view.innerHTML = `<div class="mt2 row" style="justify-content:space-between"><h2>Enrollment history</h2><a class="btn" href="#/enroll">+ Add device</a></div><div class="card mt" id="hist"><div class="pad"><div class="spin"></div></div></div>`;
  let docs;
  try {
    const q = await F.getDocs(F.query(F.collection(db, "kn_enroll"), F.where("fid", "==", user.uid)));
    docs = q.docs.map((d) => ({ code: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  } catch (e) {
    $("#hist").innerHTML = `<div class="pad note err">${esc(e.message)}</div>`;
    return;
  }
  if (!docs.length) {
    $("#hist").innerHTML = `<div class="empty"><div class="big">🗂️</div><p class="muted">No enrollments yet.</p></div>`;
    return;
  }
  const methodName = { qr: "QR code", usb: "USB", script: "Helper script", code: "Code" };
  $("#hist").innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Created</th><th>Method</th><th>For</th><th>Status</th><th></th></tr></thead>
    <tbody>${docs.map((d) => {
      const exp = d.exp?.toMillis?.() || 0;
      const status = d.used ? `<span class="tag ok">Enrolled</span> ${esc(d.deviceModel || "")}`
        : d.revoked ? `<span class="tag">Cancelled</span>`
        : exp < Date.now() ? `<span class="tag">Expired</span>` : `<span class="tag warn">Waiting</span>`;
      const who = whoText({ shared: d.shared, childIds: d.childIds });
      const created = d.createdAt?.toDate?.() ? d.createdAt.toDate().toLocaleString() : "";
      const active = !d.used && !d.revoked && exp > Date.now();
      return `<tr><td>${esc(created)}<div class="muted small">${esc(d.deviceName || "")}</div></td><td>${methodName[d.method] || esc(d.method)}</td><td>${esc(who)}</td><td>${status}</td>
        <td>${active ? `<button class="btn danger small" data-code="${esc(d.code)}">Cancel code</button>` : ""}</td></tr>`;
    }).join("")}</tbody></table></div>`;
  $("#hist").onclick = async (e) => {
    const b = e.target.closest("button[data-code]");
    if (!b) return;
    if (!confirm("Cancel this enrollment code? A device that hasn't used it yet won't be able to join.")) return;
    await F.updateDoc(F.doc(db, "kn_enroll", b.dataset.code), { revoked: true }).then(renderHistory).catch((er) => toast(er.message));
  };
}

// ------------------------------------------------------------------ help

function renderHelp() {
  view.innerHTML = `
  <article class="card pad mt2" style="max-width:820px">
    <h2>How Kinly enrollment works</h2>
    <p class="muted">Kinly uses Android Enterprise's <b>fully managed device</b> mode: the Kinly app becomes the device's <b>Device Owner</b>, which lets it hide apps, turn off the Play Store, block installs and lock settings. Android allows this in two ways:</p>
    <h3 class="mt2">1. USB (adb) from a computer</h3>
    <ul>
      <li>Works with Chrome or Edge on Windows, macOS, Linux and ChromeOS (WebUSB). Firefox and Safari can't do it. Phones and tablets can't act as the computer.</li>
      <li>Installing the app over USB is one step; making it Device Owner (<kbd>dpm set-device-owner</kbd>) is a separate step that Android only allows when the device has <b>no accounts</b> (Google or otherwise) and <b>only one user</b> (no guest, second space, work profile or dual apps). You remove accounts yourself; Kinly never does it.</li>
      <li>Some manufacturers add rules: Xiaomi/Redmi/POCO need “Install via USB” and “USB debugging (Security settings)”, which may require signing in to a Mi account (remove it again before the owner step). Some models block <kbd>dpm</kbd> over USB entirely; use QR then.</li>
      <li>On Windows the device must use a WinUSB-compatible ADB driver (most do; otherwise install the manufacturer's driver). Only one program can use the device at a time: close Android Studio or run <kbd>adb kill-server</kbd>.</li>
      <li>If the browser can't connect at all, use the helper script with Google's official adb tool. It does the same checks and steps.</li>
    </ul>
    <h3 class="mt2">2. QR code during initial setup</h3>
    <ul>
      <li>Supported from Android 7.0. The device must be new or <b>factory-reset</b> (everything on it is erased).</li>
      <li>On the first welcome screen, tap the same spot <b>6 times</b> to open the QR reader. Android 7–8 first ask for Wi-Fi to download a reader; Android 9+ have one built in.</li>
      <li>The QR uses the official <kbd>android.app.extra.PROVISIONING_*</kbd> extras: Android downloads the Kinly app from this site, verifies it against the signing certificate checksum, installs it, and makes it Device Owner. The one-time enrollment code travels in the admin extras bundle.</li>
      <li>After a reset, Factory Reset Protection may ask for the previous Google account first. That's normal.</li>
    </ul>
    <h3 class="mt2">Security</h3>
    <ul>
      <li>Enrollment codes are random, single-use and expire after 24 hours. You can cancel unused codes in Enrollment history.</li>
      <li>Each device signs in with its own identity and can only read its own settings. Only parents in your family can change them (enforced by the database rules).</li>
    </ul>
    <h3 class="mt2">Kids Mode</h3>
    <ul>
      <li>Uses Android's Lock Task Mode (kiosk) and a locked home screen. Settings, the normal launcher, notifications and recent apps can't be opened while it's on. The power menu (emergency call) and lock screen keep working.</li>
      <li>Only works with Kinly as Device Owner. Apps a parent adds can still open their own links or settings pages inside themselves.</li>
    </ul>
    <h3 class="mt2">Web filter</h3>
    <ul>
      <li>Blocks sites by category or by address in every app, using a small filter inside the Kinly app (Android shows it as a VPN). Only site names are checked, on the device and by Cloudflare's DNS; pages and messages don't pass through Kinly.</li>
      <li>Blocked sites show your own block page, also in Chrome. For that, Kinly installs a certificate made on the device itself, and uses it only for blocked and redirected sites. Allowed sites stay encrypted end to end.</li>
      <li>Kinsurf, the optional Kinly browser, replaces Chrome and adds shortcuts and an "only approved sites" mode.</li>
    </ul>
    <h3 class="mt2">What Kinly can't do</h3>
    <ul><li>Read messages, chats, calls, photos or browsing history, or show the screen remotely. (Location is only shared when a parent turns it on for that device.) Set per-app time limits.</li></ul>
    <p class="mt2"><a class="btn" href="#/">Back</a></p>
  </article>`;
}
// The first render happens in onAuthStateChanged, once Firebase knows whether someone is signed in.
