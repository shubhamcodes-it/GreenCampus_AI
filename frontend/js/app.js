const $ = (selector) => document.querySelector(selector);
const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const modalIds = ["reportModal", "entryModal"];
const LOCAL_STORAGE_KEY = "green-campus-ai-local-v1";
const LOCAL_BUILDINGS = {
  library: { name: "Main library", energyTarget: 343, waterTarget: 4457, metered: true },
  science: { name: "Science block", energyTarget: 420, waterTarget: 4913, metered: true },
  residence: { name: "Residence hall", energyTarget: 290, waterTarget: 3478, metered: true },
  commons: { name: "Student commons", energyTarget: 155, waterTarget: 2450, metered: false }
};
let toastTimer;
let currentDashboard = null;
let memoryStore = null;

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 3200);
}

function localDate(offset = 0) {
  const day = new Date();
  day.setHours(12, 0, 0, 0);
  day.setDate(day.getDate() + offset);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

function createLocalSeed() {
  const state = { readings: [], audits: [], reports: [], actions: [], nextReportId: 1 };
  const samples = {
    energy: {
      library: [392, 384, 376, 398, 388, 391, 418],
      science: [432, 428, 435, 439, 422, 428, 512],
      residence: [358, 350, 362, 355, 349, 357, 354]
    },
    water: {
      library: [5200, 5100, 5050, 5180, 5150, 5210, 6460],
      science: [7050, 6980, 7100, 7020, 7140, 7010, 7120],
      residence: [4950, 5030, 4990, 5100, 5160, 5120, 5040]
    }
  };
  Object.entries(samples).forEach(([metric, buildings]) => Object.entries(buildings).forEach(([building, values]) => {
    values.forEach((value, index) => state.readings.push({ metric, building, date: localDate(index - 6), value }));
  }));
  [
    ["library", 100, 72], ["science", 100, 68], ["residence", 100, 74], ["commons", 100, 74]
  ].forEach(([building, totalItems, correctlySorted]) => state.audits.push({ building, totalItems, correctlySorted, note: "Sample audit", at: new Date().toISOString() }));
  state.actions = [
    { id: "water", title: "Inspect the library’s overnight water use", category: "water", building: "Main library", detail: "Facilities check", estimate: "~3,200 L / week", potentialEnergy: 0, potentialWater: 3200, potentialWaste: 0, completed: false },
    { id: "energy", title: "Switch off idle lab equipment after 9 PM", category: "energy", building: "Science block", detail: "Energy action", estimate: "~45 kWh / day", potentialEnergy: 45, potentialWater: 0, potentialWaste: 0, completed: false },
    { id: "waste", title: "Refresh recycling labels in the commons", category: "waste", building: "Student commons", detail: "Waste action", estimate: "~18 kg / week", potentialEnergy: 0, potentialWater: 0, potentialWaste: 18, completed: false }
  ];
  return state;
}

function readLocalStore() {
  if (memoryStore) return memoryStore;
  try {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && Array.isArray(parsed.readings) && Array.isArray(parsed.actions)) return parsed;
    }
  } catch { /* file previews can restrict storage; keep this session usable in memory */ }
  memoryStore = createLocalSeed();
  writeLocalStore(memoryStore);
  return memoryStore;
}

function writeLocalStore(state) {
  memoryStore = state;
  try { localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state)); } catch { /* use in-memory state for this browser session */ }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function localDashboard(state, selected) {
  if (selected !== "all" && !LOCAL_BUILDINGS[selected]) throw new Error("Unknown building");
  const metered = selected === "all" ? Object.keys(LOCAL_BUILDINGS).filter((key) => LOCAL_BUILDINGS[key].metered) : (LOCAL_BUILDINGS[selected].metered ? [selected] : []);
  const auditBuildings = selected === "all" ? Object.keys(LOCAL_BUILDINGS) : [selected];
  const current = { energy: 0, water: 0 };
  const targets = { energy: 0, water: 0 };
  const latest = {};
  metered.forEach((building) => ["energy", "water"].forEach((metric) => {
    const row = state.readings.filter((item) => item.building === building && item.metric === metric).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!row) return;
    latest[`${building}:${metric}`] = row;
    current[metric] += row.value;
    targets[metric] += LOCAL_BUILDINGS[building][`${metric}Target`];
  }));
  const latestAudits = auditBuildings.map((building) => state.audits.filter((item) => item.building === building).sort((a, b) => b.at.localeCompare(a.at))[0]).filter(Boolean);
  const totalItems = latestAudits.reduce((sum, item) => sum + item.totalItems, 0);
  const correctItems = latestAudits.reduce((sum, item) => sum + item.correctlySorted, 0);
  const latestAuditAt = latestAudits.map((item) => item.at).sort().at(-1) || null;
  const wasteSorted = totalItems ? Math.round(100 * correctItems / totalItems) : 0;
  const energyScore = current.energy ? Math.max(0, Math.min(100, Math.round(100 * targets.energy / current.energy))) : 0;
  const waterScore = current.water ? Math.max(0, Math.min(100, Math.round(100 * targets.water / current.water))) : 0;
  const wasteScore = wasteSorted ? Math.max(0, Math.min(100, Math.round(100 * wasteSorted / 87))) : 0;
  const score = Math.round((energyScore + waterScore + wasteScore) / 3);

  const week = Array.from({ length: 7 }, (_, index) => localDate(index - 6));
  const history = {};
  ["energy", "water"].forEach((metric) => {
    history[metric] = Object.fromEntries(week.map((day) => [day, state.readings.filter((item) => item.metric === metric && metered.includes(item.building) && item.date === day).reduce((sum, item) => sum + item.value, 0)]));
  });
  const weeklyEnergy = week.map((day) => ({ date: day, label: new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" }), value: Math.round(history.energy[day]) }));
  const weeklyWater = week.map((day) => ({ date: day, label: new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" }), value: Math.round(history.water[day]) }));
  const change = (metric) => {
    const prior = week.slice(0, 6).map((day) => history[metric][day]).filter((value) => value > 0);
    const average = prior.length ? prior.reduce((sum, value) => sum + value, 0) / prior.length : 0;
    return average ? Math.round((current[metric] - average) / average * 1000) / 10 : 0;
  };

  const insights = [];
  const insightBuildings = selected === "all" ? Object.keys(LOCAL_BUILDINGS) : [selected];
  insightBuildings.forEach((building) => {
    if (!LOCAL_BUILDINGS[building].metered) return;
    ["energy", "water"].forEach((metric) => {
      const row = latest[`${building}:${metric}`];
      if (!row) return;
      const prior = state.readings.filter((item) => item.building === building && item.metric === metric && item.date < row.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7).map((item) => item.value);
      if (prior.length < 3) return;
      const delta = (row.value - median(prior)) / median(prior);
      if (delta <= (metric === "water" ? .20 : .15)) return;
      const water = metric === "water";
      insights.push({
        id: `anomaly-${building}-${metric}`, category: metric, building: LOCAL_BUILDINGS[building].name,
        title: water ? "Unusual water use detected" : "Energy use is above its usual level",
        description: `Today's reading is ${Math.round(delta * 100)}% above this building’s recent median. ${water ? "Check for a running fixture or leak." : "Review after-hours equipment use."}`,
        severity: delta >= .23 ? "high" : "medium", severityLabel: delta >= .23 ? "High priority" : "Review",
        potential: water ? "~3,200 L / week" : "~45 kWh / day", actionId: water ? "water" : "energy", kind: "anomaly"
      });
    });
  });
  if (totalItems && wasteSorted < 78) insights.push({
    id: "waste-audit-opportunity", category: "waste", building: "Campus waste audits", title: "Recycling contamination can be reduced",
    description: `Recent audits show ${100 - wasteSorted}% of sampled items were placed in the wrong stream. Clearer bin labels may help.`,
    severity: "opportunity", severityLabel: "Opportunity", potential: "~18 kg / week", actionId: "waste", kind: "audit"
  });
  state.reports.filter((report) => report.status === "open").slice().reverse().forEach((report) => insights.push({
    id: `report-${report.id}`, category: report.type.toLowerCase(), building: LOCAL_BUILDINGS[report.building].name,
    title: "New campus report received", description: report.description, severity: "report", severityLabel: "Student report",
    potential: "Queued for review", actionId: null, kind: "report"
  }));
  const filteredInsights = selected === "all" ? insights : insights.filter((item) => item.building === LOCAL_BUILDINGS[selected].name || (item.category === "waste" && item.building === "Campus waste audits"));
  const priority = { high: 0, medium: 1, opportunity: 2, report: 3 };
  filteredInsights.sort((a, b) => (priority[a.severity] ?? 4) - (priority[b.severity] ?? 4));
  const completed = state.actions.filter((item) => item.completed);
  const impact = {
    energy: completed.reduce((sum, item) => sum + item.potentialEnergy, 0),
    water: completed.reduce((sum, item) => sum + item.potentialWater, 0),
    waste: completed.reduce((sum, item) => sum + item.potentialWaste, 0),
    completed: completed.length,
    goalProgress: Math.min(100, Math.round(completed.length / 5 * 100))
  };
  return {
    storage: "browser", building: selected,
    buildingName: selected === "all" ? "All buildings" : LOCAL_BUILDINGS[selected].name,
    metrics: { score, energy: Math.round(current.energy), water: Math.round(current.water), wasteSorted, energyScore, waterScore, wasteScore, energyChange: change("energy"), waterChange: change("water") },
    weeklyEnergy, weeklyEnergyTotal: weeklyEnergy.reduce((sum, item) => sum + item.value, 0),
    weeklyWater, weeklyWaterTotal: weeklyWater.reduce((sum, item) => sum + item.value, 0),
    wasteDetail: { totalItems, correctlySorted: correctItems, contaminated: Math.max(0, totalItems - correctItems), auditCount: latestAudits.length, latestAuditAt },
    insights: filteredInsights.slice(0, 8), actions: state.actions, impact,
    sourceCounts: { energyReadings: state.readings.filter((item) => item.metric === "energy").length, waterReadings: state.readings.filter((item) => item.metric === "water").length, wasteAudits: state.audits.length, reports: state.reports.length }
  };
}

function localApi(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  if (method === "GET" && path === "/api/health") return { status: "ok", app: "Green Campus AI", storage: "browser" };
  if (method === "GET" && path.startsWith("/api/dashboard")) {
    const query = path.split("?")[1] || "";
    const selected = new URLSearchParams(query).get("building") || "all";
    return localDashboard(readLocalStore(), selected);
  }
  if (method !== "POST") throw new Error("Unsupported local request.");
  const state = readLocalStore();
  let data;
  try { data = JSON.parse(options.body || "{}"); } catch { throw new Error("Invalid form data."); }
  if (path === "/api/reports") {
    const type = String(data.type || "");
    const description = String(data.description || "").trim();
    if (!["Energy", "Water", "Waste"].includes(type)) throw new Error("Choose Energy, Water, or Waste for the issue type.");
    if (!LOCAL_BUILDINGS[data.building]) throw new Error("Choose a valid campus building.");
    if (description.length < 5 || description.length > 500) throw new Error("Description must be between 5 and 500 characters.");
    state.reports.push({ id: state.nextReportId++, type, building: data.building, description, status: "open", at: new Date().toISOString() });
    writeLocalStore(state);
    return { ok: true };
  }
  if (path === "/api/readings") {
    const metric = String(data.metric || "");
    const value = Number(data.value);
    if (!["energy", "water"].includes(metric)) throw new Error("Choose Energy or Water for this reading.");
    if (!LOCAL_BUILDINGS[data.building]?.metered) throw new Error("Choose a building with an energy or water meter.");
    if (!Number.isFinite(value) || value <= 0 || value > (metric === "energy" ? 100000 : 1000000)) throw new Error("Enter a positive reading within the allowed range.");
    const day = localDate();
    const index = state.readings.findIndex((item) => item.building === data.building && item.metric === metric && item.date === day);
    const item = { building: data.building, metric, date: day, value };
    if (index === -1) state.readings.push(item); else state.readings[index] = item;
    writeLocalStore(state);
    return { ok: true };
  }
  if (path === "/api/waste-audits") {
    const totalItems = Number(data.totalItems);
    const correctlySorted = Number(data.correctlySorted);
    if (!LOCAL_BUILDINGS[data.building]) throw new Error("Choose a valid campus building.");
    if (!Number.isInteger(totalItems) || totalItems < 1 || totalItems > 10000) throw new Error("Total items must be between 1 and 10,000.");
    if (!Number.isInteger(correctlySorted) || correctlySorted < 0 || correctlySorted > totalItems) throw new Error("Correctly sorted items must be between 0 and the total.");
    state.audits.push({ building: data.building, totalItems, correctlySorted, note: String(data.note || "").slice(0, 300), at: new Date().toISOString() });
    writeLocalStore(state);
    return { ok: true };
  }
  const match = path.match(/^\/api\/actions\/([^/]+)\/complete$/);
  if (match) {
    const action = state.actions.find((item) => item.id === decodeURIComponent(match[1]));
    if (!action) throw new Error("Action not found.");
    action.completed = true;
    writeLocalStore(state);
    return { ok: true };
  }
  throw new Error("Local route not found.");
}

async function api(path, options = {}) {
  if (location.protocol === "file:") return localApi(path, options);
  if (window.GreenCampusFirebaseConfigured) {
    const cloud = await window.GreenCampusFirebaseReady;
    if (!cloud) throw new Error(window.GreenCampusFirebaseErrorText?.(window.GreenCampusFirebaseError) || "Firebase could not start. Check js/firebase-config.js and your internet connection.");
    return cloud.api(path, options);
  }
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    });
  } catch (error) {
    if (location.hostname === "127.0.0.1" || location.hostname === "localhost") return localApi(path, options);
    throw error;
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response.");
  }
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}

function setConnection(mode) {
  const status = $("#connectionStatus");
  const connected = mode !== false;
  const label = mode === "browser" ? "Browser storage" : mode === "firebase" ? "Firebase connected" : mode === "firebase-preview" ? "Firebase preview · sample data" : connected ? "SQLite connected" : "Server unavailable";
  status.innerHTML = `<i></i> ${label}`;
  status.classList.toggle("offline", !connected);
  const detail = mode === "firebase" ? "Shared campus records in Cloud Firestore" : mode === "firebase-preview" ? "Sample view · sign in to save campus data" : mode === "browser" ? "Browser preview records" : "Persistent local app records";
  const dataNote = document.querySelector("#dataSources > div:first-child small");
  if (dataNote) dataNote.textContent = detail;
  const reportNote = document.querySelector("#reportModal .modal-footnote");
  if (reportNote) reportNote.textContent = mode === "firebase" ? "This issue report is private to your account in Firestore." : mode === "firebase-preview" ? "Sign in to save this report to Cloud Firestore." : "Reports are saved to this app’s local database.";
  const entryNote = document.querySelector("#entryModal .modal-footnote");
  if (entryNote) entryNote.textContent = mode === "firebase" ? "Campus readings and audits are stored in Cloud Firestore." : mode === "firebase-preview" ? "Sign in to save campus data to Cloud Firestore." : "Records are stored in the local SQLite database.";
}

function setTrend(containerId, change, unit = "%") {
  const container = document.getElementById(containerId);
  const pill = container.querySelector(".trend-pill");
  const comparison = container.querySelector(".compare-text");
  if (!change && change !== 0) {
    pill.textContent = "—";
    pill.className = "trend-pill";
    comparison.textContent = "waiting for readings";
    return;
  }
  const isDown = change < 0;
  const amount = Math.abs(change);
  pill.textContent = `${isDown ? "↓" : change > 0 ? "↑" : "→"} ${amount}${unit}`;
  pill.className = `trend-pill ${isDown ? "positive" : change > 0 ? "warning" : "positive"}`;
  comparison.textContent = "vs prior 6 days";
}

function renderMetrics(data) {
  const metrics = data.metrics;
  $("#scoreValue").textContent = metrics.score;
  $("#ringScore").textContent = metrics.score;
  $("#scoreMeter").style.width = `${metrics.score}%`;
  $(".ring-value").style.strokeDashoffset = `${257.6 * (1 - metrics.score / 100)}`;
  $(".score-card .metric-label").textContent = data.building === "all" ? "Sustainability score" : `${data.buildingName} score`;
  $("#energyValue").textContent = numberFormat.format(metrics.energy);
  $("#waterValue").textContent = numberFormat.format(metrics.water);
  $("#wasteValue").textContent = metrics.wasteSorted;
  $("#energyScore").textContent = metrics.energyScore;
  $("#waterScore").textContent = metrics.waterScore;
  $("#wasteScore").textContent = metrics.wasteScore;
  const categoryWidths = [metrics.energyScore, metrics.waterScore, metrics.wasteScore];
  document.querySelectorAll(".category-track i").forEach((bar, index) => { bar.style.width = `${categoryWidths[index]}%`; });
  setTrend("energyTrend", metrics.energyChange);
  setTrend("waterTrend", metrics.waterChange);
  const wasteTrend = $("#wasteTrend");
  wasteTrend.querySelector(".trend-pill").textContent = `${metrics.wasteSorted}%`;
  wasteTrend.querySelector(".compare-text").textContent = "correct in latest audits";
}

function renderChart(rows, total) {
  const values = rows.map((item) => item.value);
  const topValue = Math.max(500, Math.ceil(Math.max(...values, 1) / 500) * 500);
  const bottom = 172;
  const top = 12;
  const points = values.map((value, index) => ({
    x: rows.length <= 1 ? 350 : index * (700 / (rows.length - 1)),
    y: bottom - (value / topValue) * (bottom - top)
  }));
  const line = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
  const area = points.length ? `${line} L${points.at(-1).x.toFixed(1)} ${bottom} L${points[0].x.toFixed(1)} ${bottom} Z` : "";
  $("#chartLine").setAttribute("d", line);
  $("#chartArea").setAttribute("d", area);
  const pointsGroup = $("#chartPoints");
  pointsGroup.replaceChildren();
  points.forEach((point, index) => {
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", point.x);
    circle.setAttribute("cy", point.y);
    circle.setAttribute("r", index === points.length - 1 ? "5" : "3.5");
    circle.setAttribute("class", index === points.length - 1 ? "chart-point active-point" : "chart-point");
    pointsGroup.append(circle);
  });
  const axis = document.querySelector(".y-labels");
  axis.replaceChildren();
  for (let index = 4; index >= 0; index -= 1) {
    const label = document.createElement("span");
    label.textContent = numberFormat.format(Math.round(topValue * index / 4));
    axis.append(label);
  }
  const xLabels = $(".x-labels");
  xLabels.replaceChildren();
  rows.forEach((item) => {
    const label = document.createElement("span");
    label.textContent = item.label;
    xLabels.append(label);
  });
  $("#chartTotal").innerHTML = `${numberFormat.format(total)} <small>kWh</small>`;
  const peak = rows.reduce((max, row) => row.value > max.value ? row : max, rows[0] || { value: 0, label: "—" });
  document.querySelector(".chart-footer > span:last-child").innerHTML = `Peak use: <strong>${numberFormat.format(peak.value)} kWh</strong> on ${peak.label}`;
}

function categoryIcon(category) {
  return category === "energy" ? "ϟ" : category === "water" ? "≈" : "♲";
}

function categoryClass(category) {
  return ["energy", "water", "waste"].includes(category) ? category : "water";
}

function renderInsights(insights) {
  const grid = $("#insightGrid");
  grid.replaceChildren();
  const count = insights.length;
  const tag = $(".insights-panel .tag-lavender");
  tag.innerHTML = `<i>✳</i> ${count} ${count === 1 ? "insight" : "insights"}`;
  if (!count) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No new patterns found. Add readings or submit a report to refresh the analysis.";
    grid.append(empty);
    return;
  }

  insights.forEach((insight) => {
    const card = document.createElement("article");
    card.className = `insight-card insight-${categoryClass(insight.category)}`;
    const top = document.createElement("div");
    top.className = "insight-card-top";
    const icon = document.createElement("span");
    icon.className = "insight-icon";
    icon.textContent = categoryIcon(insight.category);
    const severity = document.createElement("span");
    const severityClass = insight.severity === "high" ? "severity-high" : insight.severity === "opportunity" ? "severity-low" : "severity-medium";
    severity.className = `severity ${severityClass}`;
    const severityDot = document.createElement("i");
    severity.append(severityDot, document.createTextNode(insight.severityLabel));
    top.append(icon, severity);

    const category = document.createElement("span");
    category.className = "insight-category";
    category.textContent = `${insight.category.toUpperCase()} · ${insight.building.toUpperCase()}`;
    const title = document.createElement("h3");
    title.textContent = insight.title;
    const description = document.createElement("p");
    description.textContent = insight.description;
    const impact = document.createElement("div");
    impact.className = "insight-impact";
    const impactLabel = document.createElement("span");
    impactLabel.textContent = insight.kind === "report" ? "Report status" : "Potential impact";
    const impactValue = document.createElement("strong");
    impactValue.textContent = insight.potential;
    impact.append(impactLabel, impactValue);
    card.append(top, category, title, description, impact);

    if (insight.actionId) {
      const actionButton = document.createElement("button");
      actionButton.className = "insight-action";
      actionButton.type = "button";
      actionButton.append(document.createTextNode("See suggested action"));
      const arrow = document.createElement("span");
      arrow.textContent = "→";
      actionButton.append(arrow);
      actionButton.addEventListener("click", () => highlightAction(insight.actionId));
      card.append(actionButton);
    }
    grid.append(card);
  });
}

function renderActions(actions) {
  const list = $("#actionList");
  list.replaceChildren();
  actions.forEach((action) => {
    const row = document.createElement("div");
    row.className = `action-row${action.completed ? " completed" : ""}`;
    row.dataset.actionRow = action.id;
    const icon = document.createElement("span");
    icon.className = `action-icon ${categoryClass(action.category)}`;
    icon.textContent = action.completed ? "✓" : categoryIcon(action.category);
    const copy = document.createElement("div");
    copy.className = "action-copy";
    const title = document.createElement("strong");
    title.textContent = action.title;
    const meta = document.createElement("span");
    meta.textContent = `${action.detail} · ${action.building}`;
    const estimate = document.createElement("em");
    estimate.textContent = `· ${action.estimate} potential`;
    meta.append(estimate);
    copy.append(title, meta);
    const button = document.createElement("button");
    button.className = "action-button";
    button.type = "button";
    button.textContent = action.completed ? "Logged ✓" : "Mark done";
    button.disabled = action.completed;
    button.addEventListener("click", () => completeAction(action.id));
    row.append(icon, copy, button);
    list.append(row);
  });
  const open = actions.filter((action) => !action.completed).length;
  $("#openCount").textContent = `${open} ${open === 1 ? "open" : "open"}`;
}

function renderImpact(impact) {
  $("#savedEnergy").innerHTML = `${numberFormat.format(impact.energy)} <small>kWh</small>`;
  $("#savedWater").innerHTML = `${numberFormat.format(impact.water)} <small>L</small>`;
  $("#savedWaste").innerHTML = `${numberFormat.format(impact.waste)} <small>kg</small>`;
  $("#goalPercent").textContent = `${impact.goalProgress}%`;
  $("#goalBar").style.width = `${impact.goalProgress}%`;
  if (impact.completed) {
    $("#impactHeadline").textContent = `${impact.completed} campus ${impact.completed === 1 ? "action" : "actions"} logged.`;
    $("#impactSubline").textContent = "Estimated potential from completed actions; confirm outcomes with campus readings.";
  } else {
    $("#impactHeadline").textContent = "A greener campus starts with us.";
    $("#impactSubline").textContent = "Complete an action to add to this month’s estimated impact.";
  }
}

function renderSourceCounts(counts) {
  $("#energyRecords").textContent = counts.energyReadings;
  $("#waterRecords").textContent = counts.waterReadings;
  $("#wasteRecords").textContent = counts.wasteAudits;
  $("#reportRecords").textContent = counts.reports;
}

function renderDashboard(data) {
  currentDashboard = data;
  renderMetrics(data);
  renderChart(data.weeklyEnergy, data.weeklyEnergyTotal);
  renderInsights(data.insights);
  renderActions(data.actions);
  renderImpact(data.impact);
  renderSourceCounts(data.sourceCounts);
  setConnection(data.storage || "server");
}

async function loadDashboard() {
  try {
    const building = $("#buildingSelect").value;
    const data = await api(`/api/dashboard?building=${encodeURIComponent(building)}`);
    renderDashboard(data);
  } catch (error) {
    setConnection(false);
    showToast(error.message || "Could not connect to Green Campus AI. Start the local server and retry.");
  }
}

function openModal(id, focusSelector) {
  const modal = document.getElementById(id);
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  window.setTimeout(() => document.querySelector(focusSelector)?.focus(), 20);
}

function closeModal(id) {
  const modal = document.getElementById(id);
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
}

async function submitForm(form, endpoint, successMessage) {
  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    await api(endpoint, { method: "POST", body: JSON.stringify(form.payload()) });
    form.reset();
    await loadDashboard();
    return successMessage;
  } finally {
    button.disabled = false;
  }
}

async function completeAction(actionId) {
  try {
    await api(`/api/actions/${encodeURIComponent(actionId)}/complete`, { method: "POST", body: "{}" });
    await loadDashboard();
    showToast("Action saved. Its estimated impact is now included in the dashboard.");
  } catch (error) {
    showToast(error.message);
  }
}

function highlightAction(actionId) {
  window.location.href = `actions.html?highlight=${encodeURIComponent(actionId)}`;
}

function updateEntryFields() {
  const type = $("#entryType").value;
  const waste = type === "waste";
  $("#readingField").hidden = waste;
  $("#readingValue").required = !waste;
  $("#auditFields").hidden = !waste;
  $("#auditTotal").required = waste;
  $("#auditCorrect").required = waste;
  $("#readingUnit").textContent = type === "water" ? "(L)" : "(kWh)";
  const commonsOption = $("#entryBuilding option[value='commons']");
  commonsOption.disabled = !waste;
  if (!waste && $("#entryBuilding").value === "commons") $("#entryBuilding").value = "library";
}

$(".eyebrow").lastChild.textContent = ` ${dateFormat.format(new Date()).toUpperCase()}`;

$("#buildingSelect").addEventListener("change", loadDashboard);
$("#reportButton").addEventListener("click", () => openModal("reportModal", "#issueType"));
$("#sidebarReport").addEventListener("click", () => openModal("reportModal", "#issueType"));
$("#closeModal").addEventListener("click", () => closeModal("reportModal"));
$("#closeEntryModal").addEventListener("click", () => closeModal("entryModal"));
$("#readingButton").addEventListener("click", () => {
  $("#entryType").value = "energy";
  updateEntryFields();
  openModal("entryModal", "#entryType");
});
$("#auditButton").addEventListener("click", () => {
  $("#entryType").value = "waste";
  updateEntryFields();
  openModal("entryModal", "#entryType");
});
$("#entryType").addEventListener("change", updateEntryFields);
$("#allInsights").addEventListener("click", loadDashboard);
$("#scoreMethod").addEventListener("click", () => showToast("Each category is scored against its campus benchmark; the overall score is the equally weighted average."));
$("#notificationsButton").addEventListener("click", () => { window.location.href = "insights.html"; });
document.querySelectorAll(".insight-action[data-action]").forEach((button) => button.addEventListener("click", () => highlightAction(button.dataset.action)));
document.querySelectorAll("[data-scroll]").forEach((button) => button.addEventListener("click", () => {
  document.getElementById(button.dataset.scroll)?.scrollIntoView({ behavior: "smooth", block: "start" });
}));
document.querySelectorAll(".nav-link").forEach((link) => link.addEventListener("click", () => {
  document.querySelectorAll(".nav-link").forEach((item) => item.classList.remove("active"));
  link.classList.add("active");
}));
modalIds.forEach((id) => {
  const modal = document.getElementById(id);
  modal.addEventListener("click", (event) => { if (event.target === modal) closeModal(id); });
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") modalIds.forEach((id) => {
    if (document.getElementById(id).classList.contains("open")) closeModal(id);
  });
});

$("#reportForm").payload = function payload() {
  return {
    type: $("#issueType").value,
    building: $("#issueBuilding").value,
    description: $("#issueDescription").value.trim()
  };
};
$("#reportForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const message = await submitForm(event.currentTarget, "/api/reports", "Report saved.");
    closeModal("reportModal");
    showToast(message);
    $("#insights").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    showToast(error.message);
  }
});

$("#entryForm").payload = function payload() {
  const type = $("#entryType").value;
  if (type === "waste") {
    return {
      building: $("#entryBuilding").value,
      totalItems: Number($("#auditTotal").value),
      correctlySorted: Number($("#auditCorrect").value),
      note: $("#auditNote").value.trim()
    };
  }
  return { metric: type, building: $("#entryBuilding").value, value: Number($("#readingValue").value) };
};
$("#entryForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const type = $("#entryType").value;
  const endpoint = type === "waste" ? "/api/waste-audits" : "/api/readings";
  try {
    const message = await submitForm(event.currentTarget, endpoint, type === "waste" ? "Waste audit saved and the dashboard has been updated." : "Daily reading saved and the analysis refreshed.");
    closeModal("entryModal");
    showToast(message);
  } catch (error) {
    showToast(error.message);
  }
});

updateEntryFields();
loadDashboard();

