(function () {
  const JOB_HOST = "https://southasiacareers.deloitte.com";
  const CACHE_PREFIX = "deloitte-exp-agent:v3:";
  const STORAGE_KEY = "deloitteExperienceAgent:lastScan";
  const UNKNOWN = { label: "Check JD", min: null, max: null, level: "unknown", evidence: "" };

  let state = {
    maxExperience: "all",
    hideUnknown: false
  };
  let isScanning = false;
  let isScanningAll = false;
  let lastJobSignature = "";

  function normalizeText(value) {
    return (value || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function getJobLinks() {
    const links = Array.from(document.querySelectorAll('a[href*="/job/"]'));
    const byUrl = new Map();

    for (const link of links) {
      const url = new URL(link.getAttribute("href"), JOB_HOST).href;
      const row = link.closest("tr") || link.closest("li") || link.parentElement;
      if (!row || byUrl.has(url)) continue;
      byUrl.set(url, { url, row, link });
    }

    return Array.from(byUrl.values());
  }

  function getJobLinksFromDocument(doc) {
    const links = Array.from(doc.querySelectorAll('a[href*="/job/"]'));
    const byUrl = new Map();

    for (const link of links) {
      const url = new URL(link.getAttribute("href"), JOB_HOST).href;
      if (byUrl.has(url)) continue;

      const row = link.closest("tr");
      const cells = row ? Array.from(row.children) : [];
      byUrl.set(url, {
        url,
        title: normalizeText(link.textContent),
        location: normalizeText(cells[1] ? cells[1].textContent : "")
      });
    }

    return Array.from(byUrl.values());
  }

  function classifyExperience(min, max) {
    if (min === null) return "unknown";
    if (min === 0) return "fresh";
    if (min <= 2) return "junior";
    return "senior";
  }

  function formatYears(min, max, hasOpenUpperBound) {
    if (min === null) return UNKNOWN.label;
    if (min === 0 && max === 0) return "Fresher";
    if (hasOpenUpperBound && max !== null) return `${min}-${max}+ years`;
    if (max === null) return `${min}+ years`;
    if (min === max) return `${min} years`;
    return `${min}-${max} years`;
  }

  function makeResult(min, max, evidence, hasOpenUpperBound = false) {
    return {
      min,
      max,
      hasOpenUpperBound,
      evidence,
      label: formatYears(min, max, hasOpenUpperBound),
      level: classifyExperience(min, max)
    };
  }

  function extractExperience(text) {
    const source = normalizeText(text);
    const lower = source.toLowerCase();
    const rangeSeparator = "[-\\u2010\\u2011\\u2012\\u2013\\u2014\\u2212]|to";
    const patterns = [
      new RegExp(`(?:experience|experienced|exp\\.?|work experience|relevant experience)[^\\n.]{0,80}?(\\d+(?:\\.\\d+)?)\\s*(?:${rangeSeparator})\\s*(\\d+(?:\\.\\d+)?)\\s*\\+?\\s*(?:years?|yrs?)`, "i"),
      new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(?:${rangeSeparator})\\s*(\\d+(?:\\.\\d+)?)\\s*\\+?\\s*(?:years?|yrs?)(?:\\s+of)?(?:\\s+[\\w/+&-]+){0,8}\\s+experience`, "i"),
      /(?:minimum|min\.?|at least)\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)/i,
      /(\d+(?:\.\d+)?)\s*\+\s*(?:years?|yrs?)(?:\s+of)?(?:\s+[\w/+&-]+){0,8}\s+experience/i,
      /(?:experience|experienced|exp\.?|work experience|relevant experience)[^\n.]{0,80}?(\d+(?:\.\d+)?)\s*\+\s*(?:years?|yrs?)/i,
      /(\d+(?:\.\d+)?)\s*(?:years?|yrs?)(?:\s+of)?(?:\s+[\w/+&-]+){0,8}\s+experience/i
    ];

    const lines = source
      .split(/\n|;|•|\u2022/)
      .map((line) => normalizeText(line))
      .filter(Boolean);
    const candidates = lines
      .filter((line) => /\b(exp|experience|experienced|years?|yrs?|minimum|min\.?|at least)\b/i.test(line))
      .concat(source);

    for (const candidate of candidates) {
      for (const pattern of patterns) {
        const match = candidate.match(pattern);
        if (!match) continue;

        const evidence = normalizeText(match[0]);
        const first = Number(match[1]);
        const second = match[2] ? Number(match[2]) : null;
        if (!Number.isFinite(first)) continue;

        const hasOpenUpperBound = Boolean(match[2] && /\d\s*\+\s*(?:years?|yrs?)/i.test(evidence));
        return makeResult(first, Number.isFinite(second) ? second : null, evidence, hasOpenUpperBound);
      }
    }

    const noExperiencePattern = /\b(no prior experience|required experience\s*:\s*0|0\s*(?:years?|yrs?)\s*(?:of)?\s*experience)\b/i;
    const noExperienceMatch = source.match(noExperiencePattern);
    if (noExperienceMatch) return makeResult(0, 0, noExperienceMatch[0]);

    const fresherPattern = /\b(fresher|freshers|fresh graduate|graduate trainee|campus hire|entry level|entry-level)\b/i;
    const fresherMatch = source.match(fresherPattern);
    if (fresherMatch) return makeResult(0, 0, fresherMatch[0]);

    if (lower.includes("analyst") && lower.includes("bachelor")) {
      return { ...UNKNOWN, evidence: "Analyst role, but no explicit years found" };
    }

    return UNKNOWN;
  }

  function runExtractorSelfTest() {
    const checks = [
      ["Experience 2-4 years of relevant experience across consulting", "2-4 years"],
      ["Experience 2 to 4 years of relevant experience across consulting", "2-4 years"],
      ["3-4+ years of hands-on experience in HR consulting", "3-4+ years"],
      ["Freshers can apply", "Fresher"],
      ["0-2 years of relevant experience", "0-2 years"],
      ["Minimum 4 years in SAP", "4+ years"]
    ];

    for (const [input, expected] of checks) {
      const actual = extractExperience(input).label;
      if (actual !== expected) {
        console.warn("[Deloitte Experience Agent] extractor check failed", { input, expected, actual });
      }
    }
  }

  function extractUsefulText(doc) {
    const selectors = [".jobdescription", ".jobDisplay", ".job", "main", "body"];

    for (const selector of selectors) {
      const node = doc.querySelector(selector);
      if (node) return normalizeText(node.innerText || node.textContent);
    }

    return normalizeText(doc.body ? doc.body.innerText || doc.body.textContent : "");
  }

  async function fetchJob(url) {
    const cacheKey = CACHE_PREFIX + url;
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);

    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const text = extractUsefulText(doc);
    const result = extractExperience(text);

    sessionStorage.setItem(cacheKey, JSON.stringify(result));
    return result;
  }

  async function fetchListingDocument(pageIndex) {
    const offset = pageIndex === 0 ? "" : `${pageIndex * 25}/`;
    const url = `${JOB_HOST}/go/Deloitte-India/718244/${offset}`;
    const response = await fetch(url, { credentials: "include" });
    if (!response.ok) throw new Error(`Listing page ${pageIndex + 1}: HTTP ${response.status}`);

    const html = await response.text();
    return new DOMParser().parseFromString(html, "text/html");
  }

  function getTotalJobs(doc) {
    const text = normalizeText(doc.body ? doc.body.textContent : "");
    const match = text.match(/Results\s+\d+\s*[-–]\s*\d+\s+of\s+(\d+)/i);
    return match ? Number(match[1]) : getJobLinks().length;
  }

  function renderOptionButton(value, label) {
    const active = state.maxExperience === value ? " dea-option--active" : "";
    return `<button type="button" class="dea-option${active}" data-dea-max="${value}">${label}</button>`;
  }

  function updateOptionButtons(panel) {
    for (const button of panel.querySelectorAll("[data-dea-max]")) {
      button.classList.toggle("dea-option--active", button.dataset.deaMax === state.maxExperience);
    }
  }

  function ensurePanel() {
    let panel = document.querySelector(".dea-panel");
    if (panel) return panel;

    panel = document.createElement("section");
    panel.className = "dea-panel";
    panel.innerHTML = `
      <div class="dea-panel__title">Experience Agent</div>
      <div class="dea-field">
        <div class="dea-label">Max experience</div>
        <div class="dea-options" role="group" aria-label="Max experience">
          ${renderOptionButton("all", "All")}
          ${renderOptionButton("0", "0")}
          ${renderOptionButton("1", "0-1")}
          ${renderOptionButton("2", "0-2")}
          ${renderOptionButton("3", "0-3")}
        </div>
      </div>
      <label class="dea-check">
        <input type="checkbox" data-dea-hide-unknown>
        <span>Hide unknown</span>
      </label>
      <button type="button" class="dea-rescan" data-dea-rescan>Rescan current page</button>
      <button type="button" class="dea-rescan dea-rescan--all" data-dea-scan-all>Scan all pages</button>
      <div class="dea-panel__status" data-dea-status>Ready</div>
      <div class="dea-results" data-dea-results></div>
    `;

    document.body.appendChild(panel);
    panel.addEventListener("click", (event) => {
      const maxButton = event.target.closest("[data-dea-max]");
      if (maxButton) {
        state.maxExperience = maxButton.dataset.deaMax;
        updateOptionButtons(panel);
        applyFilters();
        return;
      }

      if (event.target.closest("[data-dea-export-csv]")) {
        getStoredMatches((matches) => {
          if (!matches.length) {
            setStatus("No saved results yet");
            return;
          }
          exportMatchesCsv(matches);
        });
      }
    });
    panel.querySelector("[data-dea-hide-unknown]").addEventListener("change", (event) => {
      state.hideUnknown = event.target.checked;
      applyFilters();
    });
    panel.querySelector("[data-dea-rescan]").addEventListener("click", () => scan({ force: true }));
    panel.querySelector("[data-dea-scan-all]").addEventListener("click", () => scanAllPages());

    return panel;
  }

  function setStatus(message) {
    const panel = ensurePanel();
    const status = panel.querySelector("[data-dea-status]");
    if (status) status.textContent = message;
  }

  function renderBadge(item, result) {
    item.row.dataset.deaMin = result.min === null ? "" : String(result.min);
    item.row.dataset.deaMax = result.max === null ? "" : String(result.max);
    item.row.dataset.deaLevel = result.level;

    let badge = item.row.querySelector(".dea-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "dea-badge";
      const target = item.link.parentElement || item.row.firstElementChild || item.row;
      target.appendChild(badge);
    }

    badge.className = `dea-badge dea-badge--${result.level}`;
    badge.textContent = result.label;
    badge.title = result.evidence ? `Matched: ${result.evidence}` : "No explicit experience requirement found in the job page";
  }

  function shouldKeepResult(result) {
    const maxAllowed = state.maxExperience === "all" ? null : Number(state.maxExperience);

    if (state.hideUnknown && result.level === "unknown") return false;
    if (maxAllowed === null) return true;
    if (result.min === null) return !state.hideUnknown;
    if (maxAllowed === 0) return result.min === 0;

    const upperBound = result.max === null ? result.min : result.max;
    return upperBound <= maxAllowed;
  }

  function renderAllPageResults(matches, totalScanned) {
    const panel = ensurePanel();
    const results = panel.querySelector("[data-dea-results]");
    if (!results) return;

    const visibleMatches = matches.slice(0, 30);
    const moreCount = Math.max(0, matches.length - visibleMatches.length);
    const resultsUrl = chrome.runtime.getURL("results.html");
    results.innerHTML = `
      <div class="dea-results__summary">${matches.length} matches from ${totalScanned} jobs</div>
      <div class="dea-actions">
        <a href="${resultsUrl}" target="_blank" rel="noopener noreferrer">Open saved results</a>
        <button type="button" data-dea-export-csv>Export CSV</button>
      </div>
      ${visibleMatches.map((match) => `
        <a class="dea-result" href="${match.url}" target="_blank" rel="noopener noreferrer">
          <span class="dea-result__title">${match.title || "Untitled role"}</span>
          <span class="dea-result__meta">${match.experience.label}${match.location ? ` - ${match.location}` : ""}</span>
        </a>
      `).join("")}
      ${moreCount ? `<div class="dea-results__more">+${moreCount} more matches</div>` : ""}
    `;
  }

  async function saveAllPageResults(matches, totalScanned) {
    const payload = {
      savedAt: new Date().toISOString(),
      totalScanned,
      filterLabel: state.maxExperience === "all" ? "All" : `Max ${state.maxExperience}`,
      hideUnknown: state.hideUnknown,
      matches
    };
    await chrome.storage.local.set({ [STORAGE_KEY]: payload });
  }

  function getStoredMatches(callback) {
    chrome.storage.local.get(STORAGE_KEY, (data) => {
      callback(data[STORAGE_KEY]?.matches || []);
    });
  }

  function escapeCsv(value) {
    const text = String(value ?? "");
    return `"${text.replace(/"/g, '""')}"`;
  }

  function exportMatchesCsv(matches) {
    const headers = ["Title", "Location", "Experience", "Evidence", "URL"];
    const lines = [
      headers.map(escapeCsv).join(","),
      ...matches.map((match) => [
        match.title,
        match.location,
        match.experience?.label,
        match.experience?.evidence,
        match.url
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

  function applyFilters() {
    const maxAllowed = state.maxExperience === "all" ? null : Number(state.maxExperience);

    for (const item of getJobLinks()) {
      const minValue = item.row.dataset.deaMin;
      const maxValue = item.row.dataset.deaMax;
      const level = item.row.dataset.deaLevel;
      const min = minValue === "" || minValue === undefined ? null : Number(minValue);
      const max = maxValue === "" || maxValue === undefined ? null : Number(maxValue);

      let hide = false;
      if (state.hideUnknown && level === "unknown") hide = true;
      if (maxAllowed !== null && min !== null) {
        const isFresherFilter = maxAllowed === 0;
        if (isFresherFilter) {
          if (min !== 0) hide = true;
        } else {
          const upperBound = max === null ? min : max;
          if (upperBound > maxAllowed) hide = true;
        }
      }
      if (maxAllowed !== null && level === "unknown") hide = state.hideUnknown;

      item.row.classList.toggle("dea-hidden", hide);
    }
  }

  async function runLimited(items, limit, worker) {
    let index = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (index < items.length) {
        const current = items[index++];
        await worker(current, index);
      }
    });
    await Promise.all(runners);
  }

  async function scan(options = {}) {
    if (isScanning && !options.force) return;

    ensurePanel();
    const items = getJobLinks();
    const signature = items.map((item) => item.url).join("|");

    if (!options.force && signature && signature === lastJobSignature) {
      applyFilters();
      return;
    }

    lastJobSignature = signature;

    if (!items.length) {
      setStatus("No jobs found");
      return;
    }

    isScanning = true;
    setStatus(`Scanning 0/${items.length}`);

    try {
      let done = 0;
      await runLimited(items, 4, async (item) => {
        try {
          if (options.force) sessionStorage.removeItem(CACHE_PREFIX + item.url);
          const result = await fetchJob(item.url);
          renderBadge(item, result);
        } catch (error) {
          renderBadge(item, { ...UNKNOWN, evidence: error.message });
        } finally {
          done += 1;
          setStatus(`Scanning ${done}/${items.length}`);
        }
      });

      applyFilters();
      setStatus(`Scanned ${items.length} jobs`);
    } finally {
      isScanning = false;
    }
  }

  async function scanAllPages() {
    if (isScanningAll) return;
    if (state.maxExperience === "all" && !state.hideUnknown) {
      setStatus("Choose 0, 0-1, 0-2, or 0-3 first");
      return;
    }

    isScanningAll = true;
    const panel = ensurePanel();
    const results = panel.querySelector("[data-dea-results]");
    if (results) results.innerHTML = "";

    try {
      const totalJobs = getTotalJobs(document);
      const pageCount = Math.max(1, Math.ceil(totalJobs / 25));
      const pages = Array.from({ length: pageCount }, (_, index) => index);
      const allJobs = [];

      setStatus(`Reading listings 1/${pageCount}`);
      await runLimited(pages, 4, async (pageIndex) => {
        const doc = pageIndex === 0 ? document : await fetchListingDocument(pageIndex);
        allJobs.push(...getJobLinksFromDocument(doc));
        setStatus(`Reading listings ${Math.min(pageIndex + 1, pageCount)}/${pageCount}`);
      });

      const uniqueJobs = Array.from(new Map(allJobs.map((job) => [job.url, job])).values());
      const matches = [];
      let done = 0;

      setStatus(`Scanning all jobs 0/${uniqueJobs.length}`);
      await runLimited(uniqueJobs, 4, async (job) => {
        try {
          const experience = await fetchJob(job.url);
          if (shouldKeepResult(experience)) matches.push({ ...job, experience });
        } finally {
          done += 1;
          if (done % 10 === 0 || done === uniqueJobs.length) {
            setStatus(`Scanning all jobs ${done}/${uniqueJobs.length}`);
          }
        }
      });

      matches.sort((a, b) => {
        const aMin = a.experience.min === null ? 999 : a.experience.min;
        const bMin = b.experience.min === null ? 999 : b.experience.min;
        return aMin - bMin || a.title.localeCompare(b.title);
      });
      await saveAllPageResults(matches, uniqueJobs.length);
      renderAllPageResults(matches, uniqueJobs.length);
      setStatus(`All pages scanned: ${matches.length} matches`);
    } catch (error) {
      setStatus(`All-pages scan failed: ${error.message}`);
    } finally {
      isScanningAll = false;
    }
  }

  function observePageChanges() {
    let timer = null;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const signature = getJobLinks().map((item) => item.url).join("|");
        if (signature && signature !== lastJobSignature) scan();
      }, 500);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  runExtractorSelfTest();
  ensurePanel();
  scan();
  observePageChanges();
})();
