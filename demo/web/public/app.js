// Demo frontend: wires the inline ArgusCaptcha SDK to the protected form.
// The SDK renders the whole widget inline in this page (no iframe); the host
// page only provides the mount container and displays the result.
const cfg = window.ARGUS_DEMO || {
  sitekey: "ark_live_demo",
  endpoint: "http://localhost:8780",
  endpoints: { node: "http://localhost:8780", rust: "http://localhost:8781" },
};
const mount = document.getElementById("argus");
const tabs = document.getElementById("tabs");
const form = document.getElementById("form");
const capInput = document.getElementById("cap");
const submit = document.getElementById("submit");
const result = document.getElementById("result");
const msg = document.getElementById("msg");
const backend = document.getElementById("backend");

let currentChallenge = new URLSearchParams(location.search).get("challenge") || "auto";
let token = null;
let endpoint = new URLSearchParams(location.search).get("endpoint") || cfg.endpoint;

// The SDK bundle is self-contained (inlined CSS + inlined PoW worker): a plain
// dynamic import from the demo server is enough.
const { ArgusCaptcha } = await import("/sdk/index.js");

let captcha = null;
function build(challenge) {
  captcha?.destroy();
  token = null;
  capInput.value = "";
  submit.disabled = true;
  captcha = new ArgusCaptcha({
    sitekey: cfg.sitekey,
    endpoint,
    challenge,
    theme: "light",
    language: "en",
    embedOrigin: location.origin,
    onSuccess: (r) => {
      token = r.token;
      capInput.value = r.token;
      submit.disabled = false;
      showResult("ok", `Verified via <b>${r.challenge}</b> — risk ${r.risk}. You can submit now.`);
    },
    onError: (e) => showResult("err", `Verification failed: ${e.code} — ${e.message}`),
  });
  captcha.mount(mount);
}

if (backend && cfg.endpoints) {
  for (const [name, url] of Object.entries(cfg.endpoints)) {
    const opt = document.createElement("option");
    opt.value = url;
    opt.textContent = `${name} — ${url}`;
    if (url === endpoint) opt.selected = true;
    backend.appendChild(opt);
  }
  backend.hidden = false;
  backend.addEventListener("change", () => {
    endpoint = backend.value;
    build(currentChallenge);
  });
}

tabs.addEventListener("click", (ev) => {
  const t = ev.target.closest(".tab");
  if (!t) return;
  for (const el of tabs.querySelectorAll(".tab")) el.classList.remove("active");
  t.classList.add("active");
  currentChallenge = t.getAttribute("data-challenge");
  build(currentChallenge);
});

form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  submit.disabled = true;
  showResult("", "");
  try {
    const res = await fetch("/api/submit", {
      method: "POST",
      headers: { "content-type": "application/json", "X-Argus-Token": token || "" },
      body: JSON.stringify({ message: msg.value }),
    });
    const data = await res.json();
    if (data.ok) {
      showResult("ok", `✅ ${data.message} (challenge=${data.challenge}, risk=${data.risk})`);
    } else {
      showResult("err", `❌ ${data.error}`);
    }
  } catch (e) {
    showResult("err", `Network error: ${e}`);
  } finally {
    submit.disabled = false;
  }
});

function showResult(kind, html) {
  result.className = `result ${kind}`;
  result.innerHTML = kind ? html : "";
}

build(currentChallenge);
for (const el of tabs.querySelectorAll(".tab")) {
  el.classList.toggle("active", el.getAttribute("data-challenge") === currentChallenge);
}
