// Demo frontend: wires <argus-captcha> to the protected form.
const cfg = window.ARGUS_DEMO || { sitekey: "ark_live_demo", endpoint: "http://localhost:8080" };
const mount = document.getElementById("argus");
const tabs = document.getElementById("tabs");
const form = document.getElementById("form");
const capInput = document.getElementById("cap");
const submit = document.getElementById("submit");
const result = document.getElementById("result");
const msg = document.getElementById("msg");

let currentChallenge = "auto";
let token = null;

// The host SDK is loaded as an ES module from the service.
const { ArgusCaptcha } = await import(`${cfg.endpoint}/v1/widget/index.js`);

let captcha = null;
function build(challenge) {
  captcha?.destroy();
  token = null;
  capInput.value = "";
  submit.disabled = true;
  captcha = new ArgusCaptcha({
    sitekey: cfg.sitekey,
    endpoint: cfg.endpoint,
    challenge,
    theme: "light",
    language: "en",
    onSuccess: (r) => {
      token = r.token;
      capInput.value = r.token;
      submit.disabled = false;
      showResult("ok", `Verified via <b>${r.challenge}</b> — risk ${r.risk}. You can submit now.`);
    },
    onError: (e) => showResult("err", `Verification failed: ${e.code} — ${e.message}`),
  });
  captcha.mount(mount);
  // Kick off the widget so the "I'm human" checkbox appears.
  void captcha.execute().catch(() => {});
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
      body: JSON.stringify({ message: msg.value }),// NOTE: header carries the token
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

build("auto");
