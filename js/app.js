// Kinly enrollment portal: Google sign-in, family overview, device enrollment (USB / QR / helper), history.
import { app, db, SDK } from "./firebase-config.js";
import { qrPayload, newCode, pretty, APK_URL } from "./provisioning.js";
import { usbSupport } from "./usb.js";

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
    <p class="muted">Kinly uses Android's official Device Owner management. It reports the device model, Android version, battery and the names of home-screen apps. It never reads messages, chats, photos, passwords, browsing or location.</p>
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

let wiz = null;

function wizardCleanup() {
  if (!wiz) return;
  wiz.unsubCode?.();
  wiz.usb?.close();
  wiz = null;
}

function renderEnroll() {
  if (!wiz) wiz = { step: 1, childIds: new Set(), shared: children.size === 0, name: "", method: usbSupport().ok ? "usb" : "qr", wifi: {} };
  const labels = ["Who uses it", "How to set up", "Set up", "Done"];
  const stepsHtml = `<div class="steps">${labels.map((l, i) => `<span class="${i + 1 === wiz.step ? "on" : i + 1 < wiz.step ? "done" : ""}"><i>${i + 1 < wiz.step ? "✓" : i + 1}</i>${l}</span>`).join("")}</div>`;
  view.innerHTML = `<div class="mt2"><div class="eyebrow">Add a device</div></div>${stepsHtml}<div id="wizBody"></div>`;
  const body = $("#wizBody");
  if (wiz.step === 1) return stepWho(body);
  if (wiz.step === 2) return stepMethod(body);
  if (wiz.step === 3) return wiz.method === "usb" ? stepUsb(body) : wiz.method === "qr" ? stepQr(body) : stepScript(body);
  return stepDone(body);
}

function stepWho(body) {
  body.innerHTML = `
  <div class="card pad">
    <h2>Who will use this device?</h2>
    <p class="muted">Pick one or more children, or mark it as a shared family device. You can change this later.</p>
    <div class="chips mt" id="who">
      ${[...children.entries()].map(([id, c]) => `<span class="chip ${wiz.childIds.has(id) ? "on" : ""}" data-id="${esc(id)}"><span class="dot" style="background:${esc(c.color || COLORS[0])}">${esc((c.name || "?")[0])}</span>${esc(c.name)}</span>`).join("")}
      <span class="chip ${wiz.shared ? "on" : ""}" data-id="__shared">👨‍👩‍👧 Shared family device</span>
    </div>
    ${children.size ? "" : `<p class="small muted mt">No children yet. <a href="#/">Add them on the family page</a>, or continue with a shared device.</p>`}
    <div class="mt2" style="max-width:420px">
      <label class="field" for="devName">Device name (optional)</label>
      <input type="text" id="devName" maxlength="60" placeholder="e.g. Noa's tablet" value="${esc(wiz.name)}">
    </div>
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
  $("#next").onclick = () => {
    if (!wiz.shared && !wiz.childIds.size) return toast("Choose a child, or mark it as a shared family device.");
    wiz.name = $("#devName").value.trim();
    wiz.step = 2;
    renderEnroll();
  };
}

function stepMethod(body) {
  const usb = usbSupport();
  body.innerHTML = `
  <div class="card pad">
    <h2>How do you want to set it up?</h2>
    <div class="grid g3 mt">
      <button class="method ${wiz.method === "usb" ? "on" : ""}" data-m="usb" ${usb.ok ? "" : "disabled"}>
        <span class="tag ${usb.ok ? "ok" : "err"} badge">${usb.ok ? "Recommended" : "Not available here"}</span>
        <div class="emoji">🔌</div><h3 class="mt">USB from this computer</h3>
        <p class="muted small">Keeps the device as it is. You'll remove its accounts, turn on USB debugging and plug it in.</p>
        ${usb.ok ? "" : `<p class="small" style="color:var(--err)">${esc(usb.why)}</p>`}
      </button>
      <button class="method ${wiz.method === "qr" ? "on" : ""}" data-m="qr">
        <div class="emoji">📷</div><h3 class="mt">QR code at setup</h3>
        <p class="muted small">For a new or factory-reset device (Android 7+). Nothing to install. Everything on the device is erased by the reset.</p>
      </button>
      <button class="method ${wiz.method === "script" ? "on" : ""}" data-m="script">
        <div class="emoji">🧰</div><h3 class="mt">Helper script (fallback)</h3>
        <p class="muted small">If the browser can't reach the device (drivers, other browsers): run a small script with Google's official adb tool.</p>
      </button>
    </div>
    <div class="row mt2"><button class="btn line" id="back">Back</button><button class="btn big" id="next">Continue</button></div>
  </div>`;
  body.querySelectorAll(".method").forEach((b) => (b.onclick = () => {
    wiz.method = b.dataset.m;
    body.querySelectorAll(".method").forEach((x) => x.classList.toggle("on", x === b));
  }));
  $("#back").onclick = () => { wiz.step = 1; renderEnroll(); };
  $("#next").onclick = () => { wiz.step = 3; renderEnroll(); };
}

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
    if (d?.used && wiz && wiz.code === code && wiz.step === 3) {
      wiz.enrolledDid = d.usedBy;
      wiz.enrolledModel = d.deviceModel;
      wiz.step = 4;
      wiz.usb?.close();
      renderEnroll();
    }
  });
  return code;
}

// ---------- USB ----------

function stepUsb(body) {
  const u = (wiz.usbState ||= { stage: "prepare", log: [] });
  const log = (line) => {
    u.log.push(line);
    const el = $("#log");
    if (el) { el.textContent = u.log.join("\n"); el.scrollTop = el.scrollHeight; }
  };
  const back = `<button class="btn line" id="back">Back</button>`;

  if (u.stage === "prepare") {
    body.innerHTML = `
    <div class="card pad">
      <h2>Prepare the device</h2>
      <p class="muted">Android only lets an app become the device owner on a device with no accounts and a single user. This is Android's rule, not Kinly's.</p>
      <div class="mt">
        <div class="check"><span class="n">1</span><div><b>Remove every account from the device.</b><br><span class="muted">Settings › Passwords &amp; accounts (or Accounts) › remove Google, Samsung, Xiaomi and any other accounts. Photos, contacts and app data synced to an account stay in the cloud and come back when you add the account again after setup. Kinly will never remove accounts for you.</span></div></div>
        <div class="check"><span class="n">2</span><div><b>Turn on Developer options.</b><br><span class="muted">Settings › About phone › tap <i>Build number</i> 7 times (on Xiaomi: <i>MIUI/HyperOS version</i>).</span></div></div>
        <div class="check"><span class="n">3</span><div><b>Turn on USB debugging.</b><br><span class="muted">Settings › System › Developer options › USB debugging. Xiaomi/Redmi/POCO also need <i>Install via USB</i> and <i>USB debugging (Security settings)</i>.</span></div></div>
        <div class="check"><span class="n">4</span><div><b>Plug the device into this computer</b> with a data USB cable. Close Android Studio or any adb window first.</div></div>
      </div>
      <label class="tick mt"><input type="checkbox" id="ack"> I removed all accounts from the device and understand that Kinly will become its device manager.</label>
      <div class="row mt2">${back}<button class="btn big" id="connect" disabled>Connect device</button></div>
      <p class="small muted mt">The browser will ask which USB device to use, then the device will ask <i>"Allow USB debugging?"</i>: tick <i>Always allow</i> and tap <i>Allow</i>.</p>
    </div>`;
    $("#ack").onchange = (e) => ($("#connect").disabled = !e.target.checked);
    $("#back").onclick = () => { wiz.step = 2; renderEnroll(); };
    $("#connect").onclick = async () => {
      const { UsbEnroller } = await import("./usb.js");
      wiz.usb ||= new UsbEnroller(log);
      $("#connect").disabled = true;
      $("#connect").textContent = "Waiting for the device…";
      try {
        u.info = await wiz.usb.connect(() => toast("Look at the device: tap “Allow” on the USB debugging prompt.", 8000));
        u.stage = "check";
        renderEnroll();
      } catch (e) {
        $("#connect").disabled = false;
        $("#connect").textContent = "Connect device";
        if (!e.cancelled) toast(e.message, 9000);
      }
    };
    return;
  }

  const info = u.info || {};
  const devbox = `<div class="devbox"><div class="ic">📱</div><div><h3>${esc(info.manufacturer)} ${esc(info.model)}</h3>
    <div class="muted small">Android ${esc(info.release)} (API ${esc(info.sdk)}) · serial ${esc(info.serial || "")}</div></div>
    <div class="spacer"></div><span class="tag ok">Connected</span></div>`;

  if (u.stage === "check") {
    body.innerHTML = `<div class="card pad"><h2>Checking the device</h2><div class="mt">${devbox}</div><div id="checks" class="mt"><div class="spin"></div></div>
      <details class="mt"><summary class="muted small">Technical details</summary><pre class="log" id="log"></pre></details></div>`;
    $("#log").textContent = u.log.join("\n");
    runChecks(body, u, devbox);
    return;
  }

  if (u.stage === "enroll") {
    body.innerHTML = `<div class="card pad"><h2>Setting up Kinly</h2><div class="mt">${devbox}</div>
      <div class="mt" id="prog">
        <div class="check" id="c-install"><span class="n">1</span><div><b>Install the Kinly app</b><div class="muted small" id="t-install">Waiting</div></div></div>
        <div class="check" id="c-owner"><span class="n">2</span><div><b>Make Kinly the device owner</b><div class="muted small" id="t-owner">Waiting</div></div></div>
        <div class="check" id="c-code"><span class="n">3</span><div><b>Connect it to ${esc(family?.name || "your family")}</b><div class="muted small" id="t-code">Waiting</div></div></div>
      </div>
      <div id="enrollErr"></div>
      <details class="mt"><summary class="muted small">Technical details</summary><pre class="log" id="log"></pre></details></div>`;
    $("#log").textContent = u.log.join("\n");
    runEnroll(u);
  }
}

async function runChecks(body, u, devbox) {
  const box = $("#checks");
  let c;
  try {
    c = await wiz.usb.checks();
  } catch (e) {
    box.innerHTML = `<div class="note err">Lost the connection to the device: ${esc(e.message)}</div><div class="row mt"><button class="btn" id="retry">Reconnect</button></div>`;
    $("#retry").onclick = () => { u.stage = "prepare"; renderEnroll(); };
    return;
  }
  const items = [];
  const ok = (title, text) => items.push({ cls: "ok", title, text });
  const bad = (title, text) => items.push({ cls: "bad", title, text });
  const sdk = u.info.sdk;
  sdk >= 24 ? ok("Android version", `Android ${u.info.release} is supported.`) : bad("Android version", "Kinly needs Android 7.0 or newer.");
  if (c.owner === "com.reembir.kinly.child") ok("Device owner", "Kinly is already the device owner. It only needs to be connected to your family.");
  else if (c.owner) bad("Device owner", `Another management app (${c.owner}) already manages this device. Remove it with that app or a factory reset.`);
  else ok("Device owner", "No other management app.");
  if (c.owner !== "com.reembir.kinly.child") {
    c.accounts === 0 ? ok("Accounts", "No accounts on the device.")
      : bad("Accounts", `The device still has ${c.accounts} account(s)${c.accountTypes.length ? ` (${c.accountTypes.map(esc).join(", ")})` : ""}. Remove them in Settings › Accounts, then tap “Check again”.`);
    c.users <= 1 ? ok("Users", "One user.")
      : bad("Users", `The device has ${c.users} users or profiles (guest, second space, work profile, dual apps). Remove the extra ones.`);
  }
  const blocked = items.some((i) => i.cls === "bad");
  box.innerHTML = items.map((i) => `<div class="check ${i.cls}"><span class="n">${i.cls === "ok" ? "✓" : "!"}</span><div><b>${esc(i.title)}</b><div class="muted small">${i.text}</div></div></div>`).join("") + `
    ${blocked ? `<div class="note warn mt">Fix the items above on the device. Nothing has been changed yet.</div>`
    : `<div class="note mt"><b>Ready.</b> Kinly will be installed and made this device's manager (Android Device Owner). It can then only be removed with “Release device” in the Kinly Parent app or a factory reset.</div>`}
    <div class="row mt2"><button class="btn line" id="again">Check again</button>${blocked ? "" : `<button class="btn big" id="go">Install and set up Kinly</button>`}</div>`;
  $("#again").onclick = () => renderEnroll();
  if (!blocked) $("#go").onclick = () => { u.stage = "enroll"; u.alreadyOwner = c.owner === "com.reembir.kinly.child"; renderEnroll(); };
}

async function runEnroll(u) {
  const mark = (id, cls, text) => {
    $(`#c-${id}`).className = `check ${cls}`;
    $(`#c-${id} .n`).textContent = cls === "ok" ? "✓" : cls === "bad" ? "!" : $(`#c-${id} .n`).textContent;
    $(`#t-${id}`).textContent = text;
  };
  const fail = (id, msg) => {
    mark(id, "bad", "Failed");
    $("#enrollErr").innerHTML = `<div class="note err mt">${esc(msg)}</div><div class="row mt"><button class="btn line" id="again">Back to checks</button></div>`;
    $("#again").onclick = () => { u.stage = "check"; renderEnroll(); };
  };
  try {
    if (u.alreadyOwner) {
      mark("install", "ok", "Already installed");
    } else {
      mark("install", "run", "Downloading…");
      await wiz.usb.install(new URL("downloads/kinly-child.apk", location.href).href,
        (p) => $("#t-install") && ($("#t-install").textContent = `Copying to the device… ${Math.round(p * 100)}%`));
      mark("install", "ok", "Installed");
    }
  } catch (e) { return fail("install", e.message); }

  if (u.alreadyOwner) {
    mark("owner", "ok", "Already device owner");
  } else {
    mark("owner", "run", "Asking Android…");
    let r;
    try { r = await wiz.usb.setDeviceOwner(); } catch (e) { return fail("owner", e.message); }
    if (!r.ok) return fail("owner", r.message);
    mark("owner", "ok", r.message);
  }

  try {
    mark("code", "run", "Creating a one-time code…");
    const code = await ensureCode();
    await wiz.usb.sendCode(code);
    mark("code", "run", "Waiting for the device to sign in to your family… (it needs internet)");
  } catch (e) { return fail("code", e.message); }
}

// ---------- QR ----------

let qrLib = null;
async function loadQr() {
  if (qrLib) return qrLib;
  await new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "vendor/qrcode.js";
    s.onload = res;
    s.onerror = rej;
    document.head.appendChild(s);
  });
  qrLib = window.qrcode;
  return qrLib;
}

function drawQr(canvas, text) {
  const qr = qrLib(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount(), scale = 8, margin = 2;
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
    body.innerHTML = `<div class="card pad"><div class="note err">Couldn't create the enrollment code: ${esc(e.message)}</div></div>`;
    return;
  }
  body.innerHTML = `
  <div class="grid g2">
    <div class="card pad">
      <h2>Scan this on the device</h2>
      <div class="qrbox mt2"><canvas id="qr" aria-label="Android provisioning QR code"></canvas></div>
      <p class="center muted small mt" style="text-align:center">One-time code <b class="code" style="font-size:18px">${pretty(code)}</b> · valid 24 hours</p>
      <div class="note mt" id="wait"><span class="spin" style="width:16px;height:16px;display:inline-block;vertical-align:-3px;border-width:2px"></span>&nbsp; Waiting for the device to finish setup…</div>
      <div class="row mt noprint"><button class="btn line" id="print">Print</button><button class="btn line" id="back">Back</button></div>
    </div>
    <div class="card pad noprint">
      <h3>On the device</h3>
      <ol class="howto">
        <li><b>Factory-reset</b> it (Settings › System › Reset options › Erase all data), or switch on a new one. <span class="muted">This erases everything on it.</span></li>
        <li>On the very first <b>welcome screen</b>, tap the same empty spot <b>6 times</b>. A QR scanner opens.</li>
        <li>Android 7 and 8 first connect to Wi-Fi and download a QR reader; Android 9 and later have one built in.</li>
        <li><b>Scan the code.</b> Android downloads Kinly, checks its signature, and makes it the device manager.</li>
        <li>Finish the setup. Skip adding a Google account until Kinly says it's connected (you can add one afterwards).</li>
      </ol>
      <div class="note warn small">If 6 taps don't open a scanner, the manufacturer may have disabled it on this model, or the device isn't freshly reset. Use the USB method instead.</div>
      <h3 class="mt2">Wi-Fi in the QR (optional)</h3>
      <p class="muted small">Lets the device connect by itself during setup. The password is only placed in the picture; it's not stored.</p>
      <div class="grid g2 mt"><div><label class="field">Wi-Fi name</label><input type="text" id="ssid" autocomplete="off" value="${esc(wiz.wifi.ssid || "")}"></div>
      <div><label class="field">Password</label><input type="password" id="pass" autocomplete="off" value="${esc(wiz.wifi.password || "")}"></div></div>
    </div>
  </div>`;
  const redraw = () => drawQr($("#qr"), qrPayload(code, wiz.wifi));
  redraw();
  $("#ssid").oninput = (e) => { wiz.wifi.ssid = e.target.value.trim(); redraw(); };
  $("#pass").oninput = (e) => { wiz.wifi.password = e.target.value; redraw(); };
  $("#print").onclick = () => print();
  $("#back").onclick = () => { wiz.step = 2; renderEnroll(); };
}

// ---------- helper script ----------

async function stepScript(body) {
  body.innerHTML = `<div class="card pad"><div class="spin"></div></div>`;
  let code;
  try { code = await ensureCode(); } catch (e) {
    body.innerHTML = `<div class="card pad"><div class="note err">${esc(e.message)}</div></div>`;
    return;
  }
  body.innerHTML = `
  <div class="card pad">
    <h2>Set up with the helper script</h2>
    <p class="muted">Uses Google's official <b>adb</b> tool (Android SDK Platform-Tools). Do the same preparation as for USB: remove all accounts, turn on USB debugging, plug the device in.</p>
    <ol class="howto mt">
      <li>Download <a href="https://developer.android.com/tools/releases/platform-tools" target="_blank" rel="noopener">Platform-Tools</a> and unzip it.</li>
      <li>Download the helper: <a href="tools/kinly-provision.ps1" download>Windows (PowerShell)</a> · <a href="tools/kinly-provision.sh" download>Mac / Linux</a></li>
      <li>Run it with your one-time code:</li>
    </ol>
    <pre class="log">powershell -ExecutionPolicy Bypass -File kinly-provision.ps1 -Code ${code}</pre>
    <pre class="log mt">bash kinly-provision.sh ${code}</pre>
    <p class="muted small mt">The script checks accounts and users, installs Kinly, makes it device owner and sends this code. It changes nothing if a check fails.</p>
    <div class="note mt" id="wait">Waiting for the device… Code <b>${pretty(code)}</b> is valid 24 hours.</div>
    <div class="row mt"><button class="btn line" id="back">Back</button></div>
  </div>`;
  $("#back").onclick = () => { wiz.step = 2; renderEnroll(); };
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
        <li>${wiz.method === "qr" ? "You can now add a Google account on the device if the child needs one." : "Turn off USB debugging on the device (or turn on “Block developer options and USB debugging” in Kinly Parent). You can add accounts back now."}</li>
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
    <h3 class="mt2">What Kinly can't do</h3>
    <ul><li>Read messages, chats, calls, photos or browsing history, track location, or show the screen remotely. Block individual websites (use the family DNS filter) or set per-app time limits.</li></ul>
    <p class="mt2"><a class="btn" href="#/">Back</a></p>
  </article>`;
}
// The first render happens in onAuthStateChanged, once Firebase knows whether someone is signed in.
