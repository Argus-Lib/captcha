// Toggle the third-party provider credential fields based on the selected provider.
(() => {
  const sel = document.getElementById("provider");
  if (!sel) return;
  const fields = ["appIdField", "appSecretField", "optionsField"]
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  function update() {
    const isArgus = sel.value === "argus";
    for (const f of fields) f.classList.toggle("hidden", isArgus);
  }
  sel.addEventListener("change", update);
  update();
})();
