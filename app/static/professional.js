let catalog,
  result,
  selected = [],
  discounts = { boatPct: 0, accessoriesPct: 0 },
  customer = {},
  configurationName = "",
  currentSavedCode = null,
  language = localStorage.getItem("itb-professional-language") || "IT",
  filter = "all",
  groupFilter = "all",
  search = "";
const money = (v) =>
  "€ " +
  new Intl.NumberFormat("it-IT", {
    maximumFractionDigits: Number.isInteger(Number(v || 0)) ? 0 : 2,
  }).format(Number(v || 0));
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
const I18N = {
  IT: {
    guided: "GUIDATA",
    professional: "PROFESSIONALE",
    openSaved: "APRI SALVATA",
    reset: "AZZERA",
    search: "Cerca codice, opzione o categoria...",
    empty: "Nessuna opzione corrispondente.",
    save: "SALVA ONLINE",
    pdf: "GENERA PDF",
    first: "NOME",
    last: "COGNOME",
    company: "AZIENDA",
    config: "NOME CONFIGURAZIONE",
    boatDiscount: "SCONTO IMBARCAZIONE %",
    accDiscount: "SCONTO ACCESSORI %",
    baseBoat: "IMBARCAZIONE BASE",
    accessories: "ACCESSORI",
    discounts: "SCONTI",
    total: "TOTALE",
    allSections: "TUTTE LE SEZIONI",
    select: "SELEZIONA",
    option: "OPZIONE",
    section: "SEZIONE",
    status: "COMPATIBILITÀ / STATO",
    price: "PREZZO",
    selectedCost: "COSTO SELEZIONATO",
    "filter.all": "TUTTE",
    "filter.selected": "SELEZIONATE",
    "filter.available": "DISPONIBILI",
    "filter.incompatible": "INCOMPATIBILI",
    selectedStatus: "Selezionata",
    availableStatus: "Disponibile",
    incompatibleStatus: "Incompatibile",
    replaceStatus: "Sostituisce la selezione corrente",
    archive: "ARCHIVIO",
    savedTitle: "Configurazioni salvate",
    searchSaved: "Cerca cliente, azienda, codice o configurazione...",
    loading: "Caricamento...",
    code: "CODICE",
    customer: "CLIENTE",
    updated: "AGGIORNATA",
    actions: "AZIONI",
    open: "APRI",
    duplicate: "DUPLICA",
    noneSaved: "Nessuna configurazione salvata.",
    fixedQuantity: "La quantità è fissa per questo elemento del catalogo",
  },
  EN: {
    guided: "GUIDED",
    professional: "PROFESSIONAL",
    openSaved: "OPEN SAVED",
    reset: "RESET",
    search: "Search code, option or category...",
    empty: "No matching options.",
    save: "SAVE ONLINE",
    pdf: "GENERATE PDF",
    first: "FIRST NAME",
    last: "LAST NAME",
    company: "COMPANY",
    config: "CONFIGURATION NAME",
    boatDiscount: "BOAT DISCOUNT %",
    accDiscount: "ACCESSORIES DISCOUNT %",
    baseBoat: "BASE BOAT",
    accessories: "ACCESSORIES",
    discounts: "DISCOUNTS",
    total: "TOTAL",
    allSections: "ALL SECTIONS",
    select: "SELECT",
    option: "OPTION",
    section: "SECTION",
    status: "COMPATIBILITY / STATUS",
    price: "PRICE",
    selectedCost: "SELECTED COST",
    "filter.all": "ALL",
    "filter.selected": "SELECTED",
    "filter.available": "AVAILABLE",
    "filter.incompatible": "INCOMPATIBLE",
    selectedStatus: "Selected",
    availableStatus: "Available",
    incompatibleStatus: "Incompatible",
    replaceStatus: "Replaces current selection",
    archive: "ARCHIVE",
    savedTitle: "Saved configurations",
    searchSaved: "Search customer, company, code or configuration...",
    loading: "Loading...",
    code: "CODE",
    customer: "CUSTOMER",
    updated: "UPDATED",
    actions: "ACTIONS",
    open: "OPEN",
    duplicate: "DUPLICATE",
    noneSaved: "No saved configurations.",
    fixedQuantity: "Quantity is fixed for this catalogue item",
  },
};
const GROUPS_IT = {
  ENGINES: "Opzioni motore",
  PROPULSION: "Pacchetto propulsione",
  HULL_DECK: "Finiture scafo e coperta",
  DECK: "Attrezzatura di coperta",
  COCKPIT: "Pozzetto e interni",
  ELECTRICAL: "Impianto elettrico",
  AUDIO: "Impianto audio",
  NAV_COMMON: "Strumentazione di navigazione",
  RAYMARINE: "Pacchetto elettronica Raymarine",
  GARMIN: "Pacchetto elettronica Garmin",
  UPHOLSTERY: "Tappezzeria, tendalini e coperture",
};
const tr = (key) => (I18N[language] || I18N.IT)[key] ?? key;
function translateReason(value) {
  if (language !== "IT") return value || tr("incompatibleStatus");

  const exact = {
    Incompatible: "Incompatibile",
    "Not available": "Non disponibile",
    "Select one engine option.": "Seleziona una sola motorizzazione.",
    "The maneuvering joysticks are alternative accessories.":
      "I joystick di manovra sono accessori alternativi.",
    "Available only with Mercury F300.": "Disponibile solo con Mercury F300.",
    "Available only with Mercury V350 or V400.":
      "Disponibile solo con Mercury V350 o V400.",
    "Available only with Mercury Racing 500.":
      "Disponibile solo con Mercury Racing 500.",
    "The two engine cover finishes are alternative accessories.":
      "Le due finiture delle coperture motore sono alternative.",
    "The bow configurations are alternative accessories.":
      "Le configurazioni di prua sono alternative.",
    "Select one underwater light set.":
      "Seleziona un solo set di luci subacquee.",
    "The two audio systems are alternative accessories.":
      "I due sistemi audio sono alternativi.",
    "Raymarine and Garmin electronics cannot be combined.":
      "Gli accessori Raymarine e Garmin non possono essere combinati.",
  };

  return (exact[value] || value || tr("incompatibleStatus"))
    .replace(/^Available only with /i, "Disponibile solo con ")
    .replace(/^Requires /i, "Richiede ")
    .replace(/^Incompatible with /i, "Incompatibile con ");
}

async function api(url, options = {}) {
  const r = await fetch(url, options);
  if (!r.ok) {
    let m = `HTTP ${r.status}`;
    try {
      m = (await r.json()).detail || m;
    } catch {}
    throw new Error(m);
  }
  return r.status === 204 ? null : r.json();
}
function snapshot() {
  return {
    selectedOptions: selected,
    discounts,
    customer: {
      firstName: el("proFirst").value,
      lastName: el("proLast").value,
      company: el("proCompany").value,
    },
    configurationName: el("proConfig").value,
    currentSavedCode,
    language,
  };
}
function persist() {
  localStorage.setItem("itb-configuration-state", JSON.stringify(snapshot()));
}
function restore() {
  try {
    return JSON.parse(localStorage.getItem("itb-configuration-state") || "{}");
  } catch {
    return {};
  }
}
const el = (id) => document.getElementById(id);
async function init() {
  catalog = await api("/api/v1/models/BS120OB");
  const s = restore();
  selected = s.selectedOptions?.length
    ? s.selectedOptions
    : [catalog.model.defaultEngineCode || "ENGINE_F300"];
  discounts = s.discounts || discounts;
  customer = s.customer || {};
  configurationName = s.configurationName || "";
  currentSavedCode = s.currentSavedCode || null;
  language = s.language || language;
  buildGroups();
  wire();
  fillForm();
  translate();
  await evaluate();
}
function wire() {
  el("guidedView").onclick = () => {
    persist();
    sessionStorage.setItem("itb-resume-guided", "1");
    location.href = "/?view=guided";
  };
  el("proSearch").oninput = (e) => {
    search = e.target.value.toLowerCase();
    renderRows();
  };
  el("groupFilter").onchange = (e) => {
    groupFilter = e.target.value;
    renderRows();
  };
  document.querySelectorAll("[data-filter]").forEach(
    (b) =>
      (b.onclick = () => {
        filter = b.dataset.filter;
        document
          .querySelectorAll("[data-filter]")
          .forEach((x) => x.classList.toggle("active", x === b));
        renderRows();
      }),
  );
  el("proBoatDiscount").onchange = discountChanged;
  el("proAccDiscount").onchange = discountChanged;
  el("resetPro").onclick = reset;
  el("openSavedPro").onclick = openSavedPrompt;
  el("savePro").onclick = save;
  el("pdfPro").onclick = pdf;
  el("proEN").onclick = () => setLanguage("EN");
  el("proIT").onclick = () => setLanguage("IT");
  ["proFirst", "proLast", "proCompany", "proConfig"].forEach(
    (id) => (el(id).oninput = persist),
  );
}
function buildGroups() {
  el("groupFilter").innerHTML =
    `<option value="all">${tr("allSections")}</option>`;
  catalog.groups.forEach((g) => {
    el("groupFilter").insertAdjacentHTML(
      "beforeend",
      `<option value="${g.code}">${esc(groupName(g.code))}</option>`,
    );
  });
  el("groupFilter").value = groupFilter;
  renderSectionNav();
}
function renderSectionNav() {
  el("proSections").innerHTML = catalog.groups
    .map(
      (g) =>
        `<button data-group="${g.code}" class="${groupFilter === g.code ? "active" : ""}"><span>${esc(groupName(g.code))}</span><small>${catalog.options.filter((o) => o.group === g.code).length}</small></button>`,
    )
    .join("");
  el("proSections")
    .querySelectorAll("button")
    .forEach(
      (b) =>
        (b.onclick = () => {
          groupFilter = b.dataset.group;
          el("groupFilter").value = groupFilter;
          renderSectionNav();
          renderRows();
        }),
    );
}
function fillForm() {
  el("proFirst").value = customer.firstName || "";
  el("proLast").value = customer.lastName || "";
  el("proCompany").value = customer.company || "";
  el("proConfig").value = configurationName;
  el("proBoatDiscount").value = discounts.boatPct;
  el("proAccDiscount").value = discounts.accessoriesPct;
}
function isSingleSelectGroup(groupCode) {
  const group = catalog.groups.find((item) => item.code === groupCode);
  return Boolean(group && group.max === 1);
}
function normalizeSingleSelectGroups(codes) {
  const multiple = [];
  const single = new Map();
  for (const code of codes || []) {
    const option = catalog.options.find((item) => item.code === code);
    if (!option) continue;
    if (isSingleSelectGroup(option.group)) single.set(option.group, code);
    else if (!multiple.includes(code)) multiple.push(code);
  }
  return [...multiple, ...single.values()];
}
function canReplaceSingleSelection(option) {
  return Boolean(
    option && !option.selected && isSingleSelectGroup(option.group),
  );
}
async function evaluate() {
  selected = normalizeSingleSelectGroups(selected);
  result = await api("/api/v1/configurations/evaluate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      modelCode: "BS120OB",
      selectedOptions: selected,
      discounts,
    }),
  });
  selected = result.selectedOptions;
  persist();
  renderRows();
  renderTotals();
}
function renderRows() {
  if (!result) return;
  let rows = result.options
    .filter((o) => groupFilter === "all" || o.group === groupFilter)
    .filter((o) => {
      const q = (
        o.code +
        " " +
        o.name +
        " " +
        groupName(o.group)
      ).toLowerCase();
      if (search && !q.includes(search)) return false;
      if (filter === "selected" && !o.selected) return false;
      if (filter === "available" && (!o.available || o.selected)) return false;
      if (filter === "incompatible" && o.available) return false;
      return true;
    });
  el("proRows").innerHTML = rows
    .map((o) => {
      const status = o.selected
        ? tr("selectedStatus")
        : o.available
          ? tr("availableStatus")
          : translateReason(o.disabledReason);
      const type =
        catalog.groups.find((g) => g.code === o.group)?.max === 1
          ? "radio"
          : "checkbox";
      return `<tr class="${o.selected ? "selected" : ""} ${!o.available && !o.selected && !canReplaceSingleSelection(o) ? "incompatible" : ""}" data-code="${o.code}"><td class="select-col"><input class="row-select" type="${type}" ${o.selected ? "checked" : ""} ${!o.available && !o.selected && !canReplaceSingleSelection(o) ? "disabled" : ""}></td><td><strong>${esc(o.name)}</strong><span class="option-code">${esc(o.code)}</span></td><td>${esc(groupName(o.group))}</td><td><span class="status-pill">${esc(status)}</span></td><td class="money">${money(o.price)}</td><td class="money">${o.selected ? money(o.price) : "—"}</td></tr>`;
    })
    .join("");
  el("proEmpty").style.display = rows.length ? "none" : "block";
  el("proRows")
    .querySelectorAll("tr")
    .forEach((tr) => {
      tr.onclick = (e) => {
        if (e.target.disabled) return;
        toggle(tr.dataset.code);
      };
    });
}
function groupName(code) {
  const label = catalog.groups.find((g) => g.code === code)?.label || code;
  return language === "IT" ? GROUPS_IT[code] || label : label;
}
async function toggle(code) {
  const option = result.options.find((item) => item.code === code);
  if (!option) return;
  const single = isSingleSelectGroup(option.group);
  if (!option.available && !option.selected && !single) return;
  if (single) {
    const groupCodes = catalog.options
      .filter((item) => item.group === option.group)
      .map((item) => item.code);
    selected = selected.filter((item) => !groupCodes.includes(item));
    selected.push(code);
  } else {
    selected = option.selected
      ? selected.filter((item) => item !== code)
      : [...selected, code];
  }
  selected = normalizeSingleSelectGroups(selected);
  await evaluate();
}
function discountChanged() {
  discounts = {
    boatPct: Number(el("proBoatDiscount").value) || 0,
    accessoriesPct: Number(el("proAccDiscount").value) || 0,
  };
  evaluate();
}
function renderTotals() {
  const p = result.pricing;
  el("proBoat").textContent = money(p.boatSubtotal);
  el("proAccessories").textContent = money(p.accessoriesSubtotal);
  el("proDiscounts").textContent = "-" + money(p.discountTotal);
  el("proTotal").textContent = money(p.netTotal);
}
function payload() {
  return {
    configurationName: el("proConfig").value.trim(),
    customer: {
      firstName: el("proFirst").value.trim(),
      lastName: el("proLast").value.trim(),
      company: el("proCompany").value.trim(),
    },
    modelCode: "BS120OB",
    catalogVersion: catalog.model.catalogVersion,
    selectedOptions: selected,
    discounts,
    pricingSnapshot: result.pricing,
  };
}
function validate() {
  const p = payload();
  if (!p.configurationName || !p.customer.firstName || !p.customer.lastName)
    throw new Error(
      language === "IT"
        ? "Compila nome, cognome e nome configurazione."
        : "Enter first name, last name and configuration name.",
    );
  return p;
}
async function save() {
  try {
    const p = validate();
    feedback(language === "IT" ? "Salvataggio..." : "Saving...");
    const url = currentSavedCode
      ? `/api/v1/saved-configurations/${currentSavedCode}`
      : "/api/v1/saved-configurations";
    const d = await api(url, {
      method: currentSavedCode ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(p),
    });
    currentSavedCode = d.configurationCode;
    persist();
    feedback((language === "IT" ? "Salvata: " : "Saved: ") + currentSavedCode);
  } catch (e) {
    feedback(e.message, true);
  }
}
async function pdf() {
  try {
    const p = validate();
    feedback(language === "IT" ? "Generazione PDF..." : "Generating PDF...");
    const r = await fetch("/api/v1/documents/quote.pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(p),
    });
    if (!r.ok)
      throw new Error(
        language === "IT"
          ? "Generazione PDF non riuscita."
          : "PDF generation failed.",
      );
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (p.configurationName || "configuration") + ".pdf";
    a.click();
    feedback(language === "IT" ? "PDF generato." : "PDF generated.");
  } catch (e) {
    feedback(e.message, true);
  }
}
async function openSavedPrompt() {
  const code = prompt(
    language === "IT"
      ? "Inserisci il codice configurazione:"
      : "Enter configuration code:",
  );
  if (!code) return;
  try {
    const d = await api(
      `/api/v1/saved-configurations/${encodeURIComponent(code)}`,
    );
    selected = d.selectedOptions || [];
    discounts = d.discounts || discounts;
    customer = d.customer || {};
    configurationName = d.configurationName || "";
    currentSavedCode = d.configurationCode;
    fillForm();
    persist();
    await evaluate();
  } catch (e) {
    feedback(e.message, true);
  }
}
function reset() {
  selected = [catalog.model.defaultEngineCode || "ENGINE_F300"];
  discounts = { boatPct: 0, accessoriesPct: 0 };
  customer = {};
  configurationName = "";
  currentSavedCode = null;
  fillForm();
  evaluate();
}
function feedback(message, error = false) {
  el("proFeedback").textContent = message;
  el("proFeedback").className = "visible";
  el("proFeedback").style.background = error ? "#8b2f28" : "#111";
  setTimeout(() => (el("proFeedback").className = ""), 3500);
}
function setLanguage(l) {
  language = l;
  localStorage.setItem("itb-professional-language", l);
  el("proEN").classList.toggle("active", l === "EN");
  el("proIT").classList.toggle("active", l === "IT");
  translate();
  renderRows();
  persist();
}
function translate() {
  const table = I18N[language] || I18N.IT;
  document.documentElement.lang = language.toLowerCase();
  document.body.classList.toggle("lang-it", language === "IT");
  el("proEN").classList.toggle("active", language === "EN");
  el("proIT").classList.toggle("active", language === "IT");
  document.querySelectorAll("[data-i18n]").forEach((node) => {
    const key = node.dataset.i18n;
    if (node.tagName === "LABEL" && node.querySelector("input"))
      node.childNodes[0].nodeValue = (table[key] || key) + " ";
    else node.textContent = table[key] || key;
  });
  document
    .querySelectorAll("[data-i18n-placeholder]")
    .forEach(
      (node) =>
        (node.placeholder =
          table[node.dataset.i18nPlaceholder] || node.dataset.i18nPlaceholder),
    );
  buildGroups();
  renderSectionNav();
  if (result) renderRows();
}
init().catch((e) => feedback(e.message, true));
