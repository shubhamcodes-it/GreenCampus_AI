const $ = (selector) => document.querySelector(selector);
const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const dateFormat = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });
const buildings = {
  library: "Main library",
  science: "Science block",
  residence: "Residence hall",
  commons: "Student commons"
};
const sampleValues = {
  energy: { library: [392, 384, 376, 398, 388, 391, 418], science: [432, 428, 435, 439, 422, 428, 512], residence: [358, 350, 362, 355, 349, 357, 354] },
  water: { library: [5200, 5100, 5050, 5180, 5150, 5210, 6460], science: [7050, 6980, 7100, 7020, 7140, 7010, 7120], residence: [4950, 5030, 4990, 5100, 5160, 5120, 5040] }
};
const buildingTargets = { library: { energy: 343, water: 4457 }, science: { energy: 420, water: 4913 }, residence: { energy: 290, water: 3478 } };
const isLocalHost = location.hostname === "127.0.0.1" || location.hostname === "localhost";

async function cloudAwareFetch(url, options = {}) {
  if (window.GreenCampusFirebaseConfigured) {
    const cloud = await window.GreenCampusFirebaseReady;
    if (!cloud) throw new Error(window.GreenCampusFirebaseErrorText?.(window.GreenCampusFirebaseError) || "Firebase could not start. Check js/firebase-config.js.");
    try { return await cloud.api(url, options); }
    catch (error) { throw new Error(cloud.errorText(error)); }
  }
  const response = await fetch(url, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}

function sampleDashboard(selected) {
  const keys = selected === "all" ? Object.keys(buildingTargets) : (buildingTargets[selected] ? [selected] : []);
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date();
    day.setHours(12, 0, 0, 0);
    day.setDate(day.getDate() - 6 + index);
    return day;
  });
  const trend = (metric) => days.map((day, index) => ({
    date: day.toISOString().slice(0, 10),
    label: new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(day),
    value: keys.reduce((sum, key) => sum + sampleValues[metric][key][index], 0)
  }));
  const weeklyEnergy = trend("energy");
  const weeklyWater = trend("water");
  const currentEnergy = weeklyEnergy.at(-1).value;
  const currentWater = weeklyWater.at(-1).value;
  const energyTarget = keys.reduce((sum, key) => sum + buildingTargets[key].energy, 0);
  const waterTarget = keys.reduce((sum, key) => sum + buildingTargets[key].water, 0);
  const audits = { library: [100, 72], science: [100, 68], residence: [100, 74], commons: [100, 74] };
  const wasteKeys = selected === "all" ? Object.keys(audits) : [selected];
  const totalItems = wasteKeys.reduce((sum, key) => sum + (audits[key]?.[0] || 0), 0);
  const correctlySorted = wasteKeys.reduce((sum, key) => sum + (audits[key]?.[1] || 0), 0);
  const wasteSorted = totalItems ? Math.round(correctlySorted / totalItems * 100) : 0;
  const scoreFor = (target, value) => value ? Math.min(100, Math.round(target / value * 100)) : 0;
  const change = (rows) => {
    const average = rows.slice(0, 6).reduce((sum, item) => sum + item.value, 0) / 6;
    return average ? Math.round((rows.at(-1).value - average) / average * 1000) / 10 : 0;
  };
  const metrics = {
    score: Math.round((scoreFor(energyTarget, currentEnergy) + scoreFor(waterTarget, currentWater) + (wasteSorted ? Math.min(100, Math.round(wasteSorted / 87 * 100)) : 0)) / 3),
    energy: currentEnergy, water: currentWater, wasteSorted,
    energyScore: scoreFor(energyTarget, currentEnergy), waterScore: scoreFor(waterTarget, currentWater),
    wasteScore: wasteSorted ? Math.min(100, Math.round(wasteSorted / 87 * 100)) : 0,
    energyChange: change(weeklyEnergy), waterChange: change(weeklyWater)
  };
  const insights = [
    { category: "water", building: "Main library", title: "Unusual water use detected", description: "Today's reading is 25% above this building’s recent median. Check for a running fixture or leak.", severity: "high", severityLabel: "High priority" },
    { category: "energy", building: "Science block", title: "Energy use is above its usual level", description: "Today's reading is 19% above this building’s recent median. Review after-hours equipment use.", severity: "medium", severityLabel: "Review" },
    { category: "waste", building: "Campus waste audits", title: "Recycling contamination can be reduced", description: "Recent audits show 28% of sampled items were placed in the wrong stream. Clearer bin labels may help.", severity: "opportunity", severityLabel: "Opportunity" }
  ].filter((item) => selected === "all" || item.building === buildings[selected] || item.category === "waste");
  return {
    storage: "browser",
    building: selected, buildingName: selected === "all" ? "All buildings" : buildings[selected], metrics,
    weeklyEnergy, weeklyEnergyTotal: weeklyEnergy.reduce((sum, item) => sum + item.value, 0),
    weeklyWater, weeklyWaterTotal: weeklyWater.reduce((sum, item) => sum + item.value, 0),
    wasteDetail: { totalItems, correctlySorted, contaminated: totalItems - correctlySorted, auditCount: wasteKeys.length, latestAuditAt: new Date().toISOString() },
    insights, sourceCounts: { energyReadings: 21, waterReadings: 21, wasteAudits: 4, reports: 0 }
  };
}

async function requestDashboard(building) {
  if (location.protocol === "file:") return sampleDashboard(building);
  if (window.GreenCampusFirebaseConfigured) return cloudAwareFetch(`/api/dashboard?building=${encodeURIComponent(building)}`, { cache: "no-store" });
  let response;
  try {
    response = await fetch(`/api/dashboard?building=${encodeURIComponent(building)}`, { cache: "no-store" });
  } catch (error) {
    if (isLocalHost) return sampleDashboard(building);
    throw error;
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `Dashboard request failed (${response.status}).`);
  return payload;
}

function setConnection(connected, mode) {
  const element = $("#resourceConnection");
  const label = mode === "firebase-preview" ? "Firebase preview · sample data" : mode === "firebase" ? "Firebase connected" : mode === "browser" ? "Browser storage" : "SQLite connected";
  element.innerHTML = `<i></i> ${connected ? label : "Server unavailable"}`;
  element.classList.toggle("offline", !connected);
}

function renderDelta(id, value, hasData) {
  const element = $(id);
  if (!hasData) {
    element.textContent = "No meter connected";
    element.className = "resource-delta";
    return;
  }
  const up = value > 0;
  element.textContent = `${value > 0 ? "↑" : value < 0 ? "↓" : "→"} ${Math.abs(value)}%`;
  element.className = `resource-delta${up ? " is-up" : value < 0 ? " is-down" : ""}`;
}

function renderTrend(prefix, rows, total, unit, colorClass) {
  const values = rows.map((row) => Number(row.value) || 0);
  const maxValue = Math.max(...values, 0);
  const increment = unit === "L" ? 1000 : 250;
  const topValue = maxValue ? Math.ceil(maxValue / increment) * increment : increment;
  const bottom = 156;
  const top = 12;
  const points = values.map((value, index) => ({ x: rows.length <= 1 ? 350 : index * 700 / (rows.length - 1), y: bottom - value / topValue * (bottom - top) }));
  const line = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
  const area = points.length ? `${line} L${points.at(-1).x.toFixed(1)} ${bottom} L${points[0].x.toFixed(1)} ${bottom} Z` : "";
  $(`#${prefix}Line`).setAttribute("d", line);
  $(`#${prefix}Area`).setAttribute("d", area);
  const pointGroup = $(`#${prefix}Points`);
  pointGroup.replaceChildren();
  points.forEach((point, index) => {
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("cx", point.x);
    circle.setAttribute("cy", point.y);
    circle.setAttribute("r", index === points.length - 1 ? "4.5" : "3.4");
    circle.setAttribute("class", `resource-point ${colorClass}-point${index === points.length - 1 ? " is-current" : ""}`);
    pointGroup.append(circle);
  });
  const yAxis = $(`#${prefix}YAxis`);
  yAxis.replaceChildren();
  for (let index = 4; index >= 0; index -= 1) {
    const label = document.createElement("span");
    label.textContent = numberFormat.format(Math.round(topValue * index / 4));
    yAxis.append(label);
  }
  const xAxis = $(`#${prefix}XAxis`);
  xAxis.replaceChildren();
  rows.forEach((row) => {
    const label = document.createElement("span");
    label.textContent = row.label;
    xAxis.append(label);
  });
  $(`#${prefix}Total`).innerHTML = `${numberFormat.format(total)} <small>${unit}</small>`;
  const peak = rows.reduce((best, row) => Number(row.value) > Number(best.value) ? row : best, rows[0] || { value: 0, label: "—" });
  const title = prefix === "energy" ? "energy" : "water";
  $(`#${prefix}Peak`).textContent = maxValue ? `Peak ${title}: ${numberFormat.format(peak.value)} ${unit} · ${peak.label}` : "No meter data for this building";
}

function renderSignals(insights) {
  const list = $("#resourceSignals");
  list.replaceChildren();
  if (!insights.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No current patterns to review for this building. New readings will appear here.";
    list.append(empty);
    return;
  }
  insights.slice(0, 2).forEach((insight) => {
    const row = document.createElement("article");
    row.className = `resource-signal ${insight.category}`;
    const icon = document.createElement("span");
    icon.className = "resource-signal-icon";
    icon.textContent = insight.category === "energy" ? "ϟ" : insight.category === "waste" ? "♲" : "≈";
    const copy = document.createElement("div");
    copy.className = "resource-signal-copy";
    const title = document.createElement("strong");
    title.textContent = insight.title;
    const detail = document.createElement("small");
    detail.textContent = `${insight.building} · ${insight.description}`;
    copy.append(title, detail);
    const severity = document.createElement("span");
    severity.className = `resource-severity ${insight.severity === "opportunity" ? "opportunity" : insight.severity === "report" ? "report" : ""}`;
    severity.textContent = insight.severityLabel || "Review";
    row.append(icon, copy, severity);
    list.append(row);
  });
}

function renderDashboard(data) {
  const seededHistory = data.sourceCounts?.waterReadings === 21 || data.sourceCounts?.wasteAudits === 4
    ? sampleDashboard(data.building || $("#resourceBuilding").value)
    : null;
  if (!Array.isArray(data.weeklyWater) && data.sourceCounts?.waterReadings === 21) {
    data.weeklyWater = seededHistory.weeklyWater;
    data.weeklyWaterTotal = seededHistory.weeklyWaterTotal;
  }
  if (!data.wasteDetail && data.sourceCounts?.wasteAudits === 4) data.wasteDetail = seededHistory.wasteDetail;
  const metrics = data.metrics;
  const waste = data.wasteDetail || {};
  const hasEnergy = (data.weeklyEnergy || []).some((row) => row.value > 0);
  const hasWater = (data.weeklyWater || []).some((row) => row.value > 0);
  const hasAudit = waste.auditCount > 0 || data.building === "all" && data.sourceCounts?.wasteAudits > 0 || metrics.wasteSorted > 0 || metrics.wasteScore > 0;
  $("#resourceScore").textContent = metrics.score;
  $("#resourceScoreBar").style.width = `${metrics.score}%`;
  $("#energyValue").textContent = numberFormat.format(metrics.energy);
  $("#waterValue").textContent = numberFormat.format(metrics.water);
  $("#wasteValue").textContent = hasAudit ? metrics.wasteSorted : "—";
  $("#energyScore").textContent = metrics.energyScore;
  $("#waterScore").textContent = metrics.waterScore;
  $("#wasteScore").textContent = metrics.wasteScore;
  renderDelta("#energyDelta", metrics.energyChange, hasEnergy);
  renderDelta("#waterDelta", metrics.waterChange, hasWater);
  $("#wasteDelta").textContent = hasAudit ? "Latest audit" : "No audit recorded";
  $("#wasteAuditCount").textContent = waste.auditCount ? `${waste.auditCount} ${waste.auditCount === 1 ? "building audit" : "building audits"}` : data.sourceCounts?.wasteAudits ? `${data.sourceCounts.wasteAudits} campus audits` : "No audit count";
  $("#wasteMiniBar").style.width = `${metrics.wasteSorted || 0}%`;
  renderTrend("energy", data.weeklyEnergy || [], data.weeklyEnergyTotal || 0, "kWh", "energy");
  renderTrend("water", data.weeklyWater || [], data.weeklyWaterTotal || 0, "L", "water");

  const totalItems = Number(waste.totalItems) || 0;
  const sorted = Number(waste.correctlySorted) || 0;
  const contaminated = Number(waste.contaminated) || Math.max(0, totalItems - sorted);
  const wastePercent = hasAudit ? Number(metrics.wasteSorted) || 0 : 0;
  $("#wasteCircleValue").textContent = hasAudit ? `${wastePercent}%` : "—%";
  $("#wasteCircle").style.background = `conic-gradient(#c2a16b ${wastePercent * 3.6}deg, #f1f0e9 0deg)`;
  $("#wasteProgress").style.width = `${wastePercent}%`;
  $("#wasteAccuracyText").textContent = hasAudit ? `${wastePercent}%` : "Awaiting audit";
  $("#wasteCorrectCount").textContent = waste.totalItems ? numberFormat.format(sorted) : "—";
  $("#wasteContaminatedCount").textContent = waste.totalItems ? numberFormat.format(contaminated) : "—";
  const auditDate = waste.latestAuditAt ? new Date(waste.latestAuditAt) : null;
  $("#wasteAuditMeta").textContent = waste.totalItems ? `${numberFormat.format(totalItems)} items checked · latest ${auditDate && !Number.isNaN(auditDate.valueOf()) ? dayFormat.format(auditDate) : "audit date unavailable"}` : hasAudit ? "Audit accuracy is available; item totals will appear after the server refresh." : "No waste audit data for this view yet.";
  $("#snapshotDate").textContent = dateFormat.format(new Date()).toUpperCase();
  const storageDescription = data.storage === "browser" ? "browser preview data"
    : data.storage === "firebase" ? "shared Firestore records"
      : data.storage === "firebase-preview" ? "sample data · sign in to save"
        : "persistent local records";
  $("#sourceSummary").textContent = `Viewing ${data.buildingName || "campus"} · ${storageDescription}`;
  $("#energyRecords").textContent = data.sourceCounts?.energyReadings ?? "—";
  $("#waterRecords").textContent = data.sourceCounts?.waterReadings ?? "—";
  $("#wasteRecords").textContent = data.sourceCounts?.wasteAudits ?? "—";
  renderSignals(data.insights || []);
  setConnection(true, data.storage);
}

async function loadDashboard() {
  const building = $("#resourceBuilding").value;
  try {
    const data = await requestDashboard(building);
    renderDashboard(data);
    const url = new URL(location.href);
    if (building === "all") url.searchParams.delete("building");
    else url.searchParams.set("building", building);
    history.replaceState(null, "", `${url.pathname}${url.search}`);
  } catch (error) {
    setConnection(false);
    const list = $("#resourceSignals");
    list.replaceChildren();
    const message = document.createElement("div");
    message.className = "empty-state";
    message.textContent = error.message || "Could not load the resource dashboard.";
    list.append(message);
  }
}

const requestedBuilding = new URLSearchParams(location.search).get("building");
if (["all", ...Object.keys(buildings)].includes(requestedBuilding)) $("#resourceBuilding").value = requestedBuilding;
$("#resourceBuilding").addEventListener("change", loadDashboard);
$("#refreshResources").addEventListener("click", loadDashboard);
loadDashboard();

