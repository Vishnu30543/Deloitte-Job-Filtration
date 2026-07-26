const STORAGE_KEY = "deloitteExperienceAgent:lastScan";

let savedRows = [];
let enrichedRows = [];
let activeFit = "all";

function hasExtensionStorage() {
  return typeof chrome !== "undefined" && chrome.storage && chrome.storage.local;
}

async function readSavedScan() {
  if (hasExtensionStorage()) {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    return data[STORAGE_KEY] || null;
  }

  const raw = localStorage.getItem(STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
}

async function writeSavedScan(payload) {
  if (hasExtensionStorage()) {
    await chrome.storage.local.set({ [STORAGE_KEY]: payload });
    return;
  }

  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

async function removeSavedScan() {
  if (hasExtensionStorage()) {
    await chrome.storage.local.remove(STORAGE_KEY);
    return;
  }

  localStorage.removeItem(STORAGE_KEY);
}

function escapeCsv(value) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function exportCsv(rows) {
  const headers = ["Title", "Fit", "Score", "Location", "Experience", "Reason", "Evidence", "URL"];
  const lines = [
    headers.map(escapeCsv).join(","),
    ...rows.map((row) => [
      row.title,
      row.fitLabel,
      row.fitScore,
      row.location,
      row.experience?.label,
      row.fitReasons.join("; "),
      row.experience?.evidence,
      row.url
    ].map(escapeCsv).join(","))
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "deloitte-experience-matches.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let current = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (quoted && char === '"' && next === '"') {
      current += '"';
      index += 1;
      continue;
    }

    if (char === '"') {
      quoted = !quoted;
      continue;
    }

    if (!quoted && char === ",") {
      row.push(current);
      current = "";
      continue;
    }

    if (!quoted && (char === "\n" || char === "\r")) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(current);
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      current = "";
      continue;
    }

    current += char;
  }

  row.push(current);
  if (row.some((value) => value !== "")) rows.push(row);
  if (!rows.length) return [];

  const headers = rows.shift().map((header) => header.trim());
  return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] || ""])));
}

function parseExperienceLabel(label, evidence = "") {
  const text = String(label || "").trim();
  if (!text || /^check jd$/i.test(text)) {
    return { label: "Check JD", min: null, max: null, level: "unknown", evidence };
  }

  if (/^fresher$/i.test(text)) {
    return { label: "Fresher", min: 0, max: 0, level: "fresh", evidence };
  }

  const rangeMatch = text.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\+?\s*years?$/i);
  if (rangeMatch) {
    const min = Number(rangeMatch[1]);
    const max = Number(rangeMatch[2]);
    return { label: text, min, max, level: min === 0 ? "fresh" : min <= 2 ? "junior" : "senior", evidence };
  }

  const plusMatch = text.match(/^(\d+(?:\.\d+)?)\+\s*years?$/i);
  if (plusMatch) {
    const min = Number(plusMatch[1]);
    return { label: text, min, max: null, level: min === 0 ? "fresh" : min <= 2 ? "junior" : "senior", evidence };
  }

  return { label: text, min: null, max: null, level: "unknown", evidence };
}

function normalizeImportedRows(rows) {
  return rows
    .map((row) => {
      const title = row.Title || row.title || "";
      const location = row.Location || row.location || "";
      const url = row.URL || row.Url || row.url || "";
      const evidence = row.Evidence || row.evidence || "";
      const label = row.Experience || row.experience || "Check JD";
      return {
        title,
        location,
        url,
        experience: parseExperienceLabel(label, evidence)
      };
    })
    .filter((row) => row.title && row.url);
}

async function saveImportedRows(rows, sourceName) {
  const payload = {
    savedAt: new Date().toISOString(),
    totalScanned: rows.length,
    filterLabel: `Imported CSV: ${sourceName}`,
    hideUnknown: false,
    matches: rows
  };
  await writeSavedScan(payload);
  savedRows = rows;
  enrichedRows = savedRows.map(scoreRow);
  const summary = document.querySelector("#summary");
  summary.textContent = `${savedRows.length} imported matches from ${sourceName}.`;
  summary.dataset.baseText = summary.textContent;
  applyFilters();
}

function hasTerm(text, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
}

function findTerms(text, terms) {
  return terms.filter((term) => hasTerm(text, term));
}

function scoreRow(row) {
  const title = String(row.title || "").toLowerCase();
  const exp = row.experience || {};
  const reasons = [];
  let score = 0;

  const zeroStart = exp.min === 0;
  const checkJd = exp.level === "unknown" || exp.label === "Check JD";
  const analystTerms = findTerms(title, ["analyst", "associate analyst", "trainee", "intern", "graduate"]);
  const techTerms = findTerms(title, [
    "engineering", "engineer", "developer", "software", "java", "python", "sql", "data",
    "analytics", "cloud", "cyber", "security", "ai", "generative ai", "backend",
    "frontend", "full stack", "power bi", "d365", "sap", "oracle"
  ]);
  const seniorTerms = findTerms(title, [
    "senior", "manager", "deputy manager", "assistant manager", "director", "lead",
    "architect", "principal"
  ]);
  const nonTechTerms = findTerms(title, [
    "audit", "tax", "income tax", "business tax", "external audit", "finance",
    "forensic", "financial crime", "hr", "m&a", "merger", "actuarial", "ca"
  ]);

  if (zeroStart) {
    score += 8;
    reasons.push("0-x accepted");
  } else if (checkJd) {
    score -= 1;
    reasons.push("Check JD");
  } else if (Number.isFinite(exp.min)) {
    score -= Math.max(0, exp.min) * 3;
    reasons.push(`${exp.label} experience`);
  }

  if (analystTerms.length) {
    score += analystTerms.length * 4;
    reasons.push(`fresher-title: ${analystTerms.slice(0, 2).join(", ")}`);
  }

  if (techTerms.length) {
    score += Math.min(techTerms.length * 3, 12);
    reasons.push(`tech: ${techTerms.slice(0, 4).join(", ")}`);
  }

  if (seniorTerms.length) {
    score -= seniorTerms.length * 5;
    reasons.push(`senior-title: ${seniorTerms.slice(0, 3).join(", ")}`);
  }

  if (nonTechTerms.length) {
    score -= Math.min(nonTechTerms.length * 4, 12);
    reasons.push(`non-tech: ${nonTechTerms.slice(0, 3).join(", ")}`);
  }

  let fit = "maybe";
  let fitLabel = "Maybe";
  if (score >= 14 && zeroStart && techTerms.length && !seniorTerms.length && !nonTechTerms.length) {
    fit = "best";
    fitLabel = "Best";
  } else if (score >= 8 && (techTerms.length || analystTerms.length) && !nonTechTerms.length) {
    fit = "good";
    fitLabel = "Good";
  } else if (score <= 0 || seniorTerms.length || nonTechTerms.length) {
    fit = "avoid";
    fitLabel = "Avoid";
  }

  return {
    ...row,
    fit,
    fitLabel,
    fitScore: score,
    fitReasons: reasons.length ? reasons : ["No strong title signals"],
    isZeroStart: zeroStart,
    isCheckJd: checkJd,
    hasSeniorTitle: seniorTerms.length > 0,
    hasNonTech: nonTechTerms.length > 0
  };
}

function getFilteredRows() {
  const query = document.querySelector("#search").value.trim().toLowerCase();
  const onlyZeroStart = document.querySelector("#onlyZeroStart").checked;
  const onlyCheckJd = document.querySelector("#onlyCheckJd").checked;
  const hideSenior = document.querySelector("#hideSenior").checked;
  const hideNonTech = document.querySelector("#hideNonTech").checked;

  return enrichedRows
    .filter((row) => activeFit === "all" || row.fit === activeFit)
    .filter((row) => !onlyZeroStart || row.isZeroStart)
    .filter((row) => !onlyCheckJd || row.isCheckJd)
    .filter((row) => !hideSenior || !row.hasSeniorTitle)
    .filter((row) => !hideNonTech || !row.hasNonTech)
    .filter((row) => {
      if (!query) return true;
      return [
        row.title,
        row.location,
        row.experience?.label,
        row.experience?.evidence,
        row.fitLabel,
        row.fitReasons.join(" "),
        row.url
      ].some((value) => String(value || "").toLowerCase().includes(query));
    })
    .sort((a, b) => b.fitScore - a.fitScore || a.title.localeCompare(b.title));
}

function render(rows) {
  const tbody = document.querySelector("#rows");
  const empty = document.querySelector("#empty");
  tbody.innerHTML = "";

  if (!savedRows.length) {
    empty.hidden = false;
    return;
  }

  empty.hidden = true;
  const summary = document.querySelector("#summary");
  summary.dataset.baseText ||= summary.textContent;
  summary.textContent = `${summary.dataset.baseText} Showing ${rows.length} after filters.`;
  tbody.innerHTML = rows.map((row) => `
    <tr class="fit-${row.fit}">
      <td>${row.title || "Untitled role"}</td>
      <td><span class="fit-badge fit-badge--${row.fit}">${row.fitLabel}</span><div class="score">Score ${row.fitScore}</div></td>
      <td>${row.location || '<span class="muted">Unknown</span>'}</td>
      <td>${row.experience?.label || "Check JD"}</td>
      <td>${row.fitReasons.join("<br>")}</td>
      <td>${row.experience?.evidence || '<span class="muted">No matched text saved</span>'}</td>
      <td><a href="${row.url}" target="_blank" rel="noopener noreferrer">Open</a></td>
    </tr>
  `).join("");
}

function applyFilters() {
  render(getFilteredRows());
}

async function loadSavedScan() {
  const scan = await readSavedScan();
  savedRows = scan?.matches || [];
  enrichedRows = savedRows.map(scoreRow);

  const summary = document.querySelector("#summary");
  if (scan) {
    const savedAt = new Date(scan.savedAt).toLocaleString();
    summary.textContent = `${savedRows.length} matches from ${scan.totalScanned} jobs. Filter: ${scan.filterLabel}. Saved: ${savedAt}.`;
    summary.dataset.baseText = summary.textContent;
  } else {
    summary.textContent = hasExtensionStorage()
      ? "No saved scan yet."
      : "No saved scan in this file page yet. Import CSV to view results here.";
  }

  applyFilters();
}

document.querySelector("#search").addEventListener("input", applyFilters);
for (const button of document.querySelectorAll("[data-fit]")) {
  button.addEventListener("click", () => {
    activeFit = button.dataset.fit;
    for (const current of document.querySelectorAll("[data-fit]")) {
      current.classList.toggle("is-active", current === button);
    }
    applyFilters();
  });
}
for (const input of document.querySelectorAll("#onlyZeroStart, #onlyCheckJd, #hideSenior, #hideNonTech")) {
  input.addEventListener("change", applyFilters);
}
document.querySelector("#importCsv").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;

  const text = await file.text();
  const importedRows = normalizeImportedRows(parseCsv(text));
  if (!importedRows.length) {
    document.querySelector("#summary").textContent = "Could not import this CSV. Expected Title, Location, Experience, Evidence, URL columns.";
    return;
  }

  await saveImportedRows(importedRows, file.name);
  event.target.value = "";
});
document.querySelector("#exportCsv").addEventListener("click", () => {
  const rows = getFilteredRows();
  if (!rows.length) {
    document.querySelector("#summary").textContent = "No saved rows to export yet.";
    return;
  }
  exportCsv(rows);
});
document.querySelector("#clearResults").addEventListener("click", async () => {
  await removeSavedScan();
  savedRows = [];
  enrichedRows = [];
  document.querySelector("#summary").textContent = "No saved scan yet.";
  render([]);
});

loadSavedScan();
