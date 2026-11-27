const $ = (selector) => document.querySelector(selector);
const formatNumber = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const categoryNames = { energy: "Energy", water: "Water", waste: "Waste" };
const categoryIcons = { energy: "ϟ", water: "≈", waste: "♲" };
const buildingNames = { library: "Main library", science: "Science block", residence: "Residence hall", commons: "Student commons" };
const pageType = document.body.dataset.page;
const localKey = "green-campus-ai-local-v1";
let focusedData = null;
const isLocalHost = location.hostname === "127.0.0.1" || location.hostname === "localhost";
const sampleActions = [
  { id: "water", title: "Inspect the library’s overnight water use", category: "water", building: "Main library", detail: "Facilities check", estimate: "~3,200 L / week", potentialEnergy: 0, potentialWater: 3200, potentialWaste: 0, completed: false },
  { id: "energy", title: "Switch off idle lab equipment after 9 PM", category: "energy", building: "Science block", detail: "Energy action", estimate: "~45 kWh / day", potentialEnergy: 45, potentialWater: 0, potentialWaste: 0, completed: false },
  { id: "waste", title: "Refresh recycling labels in the commons", category: "waste", building: "Student commons", detail: "Waste action", estimate: "~18 kg / week", potentialEnergy: 0, potentialWater: 0, potentialWaste: 18, completed: false }
];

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

function localState() {
  try {
    const value = JSON.parse(localStorage.getItem(localKey) || "null");
    return value && Array.isArray(value.actions) ? value : { actions: sampleActions.map((action) => ({ ...action })) };
  } catch {
    return { actions: sampleActions.map((action) => ({ ...action })) };
  }
}

function samplePayload(building = "all") {
  const saved = localState();
  const actions = sampleActions.map((action) => ({
    ...action,
    completed: Boolean(saved.actions.find((row) => row.id === action.id)?.completed)
  }));
  const library = [
    { id: "water-library", category: "water", building: "Main library", title: "Unusual water use detected", description: "Today's reading is 25% above this building’s recent median. Check for a running fixture or leak.", severity: "high", severityLabel: "High priority", potential: "~3,200 L / week", actionId: "water" },
    { id: "energy-science", category: "energy", building: "Science block", title: "Energy use is above its usual level", description: "Today's reading is 19% above this building’s recent median. Review after-hours equipment use.", severity: "medium", severityLabel: "Review", potential: "~45 kWh / day", actionId: "energy" },
    { id: "waste-campus", category: "waste", building: "Campus waste audits", title: "Recycling contamination can be reduced", description: "Recent audits show 28% of sampled items were placed in the wrong stream. Clearer bin labels may help.", severity: "opportunity", severityLabel: "Opportunity", potential: "~18 kg / week", actionId: "waste" }
  ].filter((item) => building === "all" || item.building === buildingNames[building] || item.category === "waste");
  const completed = actions.filter((item) => item.completed);
  const impact = {
    energy: completed.reduce((sum, item) => sum + item.potentialEnergy, 0),
    water: completed.reduce((sum, item) => sum + item.potentialWater, 0),
    waste: completed.reduce((sum, item) => sum + item.potentialWaste, 0),
    completed: completed.length,
    goalProgress: Math.min(100, Math.round(completed.length / 5 * 100))
  };
  return { insights: library, actions, impact, storage: "browser" };
}

async function getDashboard(building = "all") {
  if (location.protocol === "file:") return samplePayload(building);
  if (window.GreenCampusFirebaseConfigured) return cloudAwareFetch(`/api/dashboard?building=${encodeURIComponent(building)}`, { cache: "no-store" });
  let response;
  try {
    response = await fetch(`/api/dashboard?building=${encodeURIComponent(building)}`, { cache: "no-store" });
  } catch (error) {
    if (isLocalHost) return samplePayload(building);
    throw error;
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Dashboard request failed (${response.status}).`);
  return data;
}

async function completeAction(id) {
  const completeInBrowser = () => {
    const state = localState();
    const action = state.actions.find((item) => item.id === id);
    if (action) action.completed = true;
    localStorage.setItem(localKey, JSON.stringify(state));
  };
  if (location.protocol === "file:") return completeInBrowser();
  if (window.GreenCampusFirebaseConfigured) return cloudAwareFetch(`/api/actions/${encodeURIComponent(id)}/complete`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
  });
  let response;
  try {
    response = await fetch(`/api/actions/${encodeURIComponent(id)}/complete`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
    });
  } catch (error) {
    if (isLocalHost) return completeInBrowser();
    throw error;
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not save that action.");
}

function connection(connected, storage) {
  const status = $("#focusConnection");
  if (!status) return;
  const label = storage === "firebase-preview" ? "Firebase preview · sample data" : storage === "firebase" ? "Firebase connected" : storage === "browser" ? "Browser storage" : "SQLite connected";
  status.innerHTML = `<i></i> ${connected ? label : "Server unavailable"}`;
  status.classList.toggle("offline", !connected);
}

function categoryClass(category) {
  return Object.hasOwn(categoryNames, category) ? category : "water";
}

function filterInsights(items) {
  const category = $("#insightCategory").value;
  const priority = $("#insightPriority").value;
  const query = $("#insightSearch").value.trim().toLowerCase();
  return items.filter((item) => {
    if (category !== "all" && item.category !== category) return false;
    if (priority === "review" && item.severity !== "medium") return false;
    if (priority !== "all" && priority !== "review" && item.severity !== priority) return false;
    if (query && ![item.title, item.description, item.building, categoryNames[item.category]].join(" ").toLowerCase().includes(query)) return false;
    return true;
  });
}

function renderInsights(data) {
  const allInsights = data.insights || [];
  const insights = filterInsights(allInsights);
  const highCount = insights.filter((item) => item.severity === "high").length;
  const locationCount = new Set(insights.map((item) => item.building)).size;
  const hasFilters = $("#insightCategory").value !== "all" || $("#insightPriority").value !== "all" || Boolean($("#insightSearch").value.trim());
  $("#clearInsightFilters").hidden = !hasFilters;
  $("#insightHeroCount").textContent = insights.length;
  $("#highPriorityCount").textContent = highCount;
  $("#insightCount").textContent = insights.length;
  $("#locationsCount").textContent = locationCount;
  const grid = $("#insightGrid");
  grid.replaceChildren();
  if (!insights.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = allInsights.length ? "No insights match those filters. Try a different search or clear the filters." : "No current patterns for this building. Add readings or reports to refresh the analysis.";
    grid.append(empty);
    return;
  }
  insights.forEach((item) => {
    const card = document.createElement("article");
    card.className = `insight-card insight-${categoryClass(item.category)}`;
    const top = document.createElement("div");
    top.className = "insight-card-top";
    const icon = document.createElement("span");
    icon.className = "insight-icon";
    icon.textContent = categoryIcons[item.category] || "⌁";
    const severity = document.createElement("span");
    const severityClass = item.severity === "high" ? "severity-high" : item.severity === "opportunity" ? "severity-low" : "severity-medium";
    severity.className = `severity ${severityClass}`;
    const dot = document.createElement("i");
    severity.append(dot, document.createTextNode(item.severityLabel || "Review"));
    top.append(icon, severity);
    const label = document.createElement("span");
    label.className = "insight-category";
    label.textContent = `${(categoryNames[item.category] || "Campus").toUpperCase()} · ${(item.building || "Campus").toUpperCase()}`;
    const title = document.createElement("h3");
    title.textContent = item.title;
    const description = document.createElement("p");
    description.textContent = item.description;
    const impact = document.createElement("div");
    impact.className = "insight-impact";
    const impactLabel = document.createElement("span");
    impactLabel.textContent = item.kind === "report" ? "Report status" : "Potential impact";
    const impactValue = document.createElement("strong");
    impactValue.textContent = item.potential || "Review suggested";
    impact.append(impactLabel, impactValue);
    card.append(top, label, title, description, impact);
    if (item.actionId) {
      const action = document.createElement("a");
      action.className = "insight-action";
      action.href = `actions.html?highlight=${encodeURIComponent(item.actionId)}`;
      action.append(document.createTextNode("See suggested action"));
      const arrow = document.createElement("span");
      arrow.textContent = "→";
      action.append(arrow);
      card.append(action);
    }
    grid.append(card);
  });
}

function actionIcon(category) {
  return categoryIcons[category] || "✓";
}

function renderActions(data) {
  const actions = data.actions || [];
  const openActions = actions.filter((item) => !item.completed);
  const potential = openActions.reduce((value, item) => ({
    energy: value.energy + (Number(item.potentialEnergy) || 0),
    water: value.water + (Number(item.potentialWater) || 0),
    waste: value.waste + (Number(item.potentialWaste) || 0)
  }), { energy: 0, water: 0, waste: 0 });
  $("#openActionCount").textContent = openActions.length;
  $("#completedActionCount").textContent = actions.length - openActions.length;
  $("#energyPotential").textContent = formatNumber.format(potential.energy);
  $("#waterPotential").textContent = formatNumber.format(potential.water);
  $("#wastePotential").textContent = formatNumber.format(potential.waste);

  const category = $("#actionCategory").value;
  const state = $("#actionState").value;
  const building = $("#actionBuilding").value;
  const visible = actions.filter((item) => {
    if (category !== "all" && item.category !== category) return false;
    if (state === "open" && item.completed) return false;
    if (state === "completed" && !item.completed) return false;
    if (building !== "all" && item.building !== buildingNames[building]) return false;
    return true;
  });
  $("#actionListCount").textContent = `${visible.length} ${visible.length === 1 ? "action" : "actions"}`;
  const grid = $("#actionGrid");
  grid.replaceChildren();
  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No actions match these filters.";
    grid.append(empty);
    return;
  }
  visible.forEach((item) => {
    const card = document.createElement("article");
    card.className = `task-card${item.completed ? " completed" : ""}`;
    card.id = `action-${item.id}`;
    const top = document.createElement("div");
    top.className = "task-card-top";
    const icon = document.createElement("span");
    icon.className = `task-card-icon ${categoryClass(item.category)}`;
    icon.textContent = item.completed ? "✓" : actionIcon(item.category);
    const categoryLabel = document.createElement("span");
    categoryLabel.className = "task-card-category";
    categoryLabel.textContent = `${categoryNames[item.category] || "Campus"} action · ${item.detail || "Recommended"}`;
    const status = document.createElement("span");
    status.className = "task-card-state";
    status.textContent = item.completed ? "Logged" : "Open";
    top.append(icon, categoryLabel, status);
    const title = document.createElement("h3");
    title.textContent = item.title;
    const meta = document.createElement("p");
    meta.textContent = item.building ? `Suggested for ${item.building}. Complete the check and record your action.` : "Complete the check and record your action.";
    const estimate = document.createElement("div");
    estimate.className = "task-impact";
    const estimateLabel = document.createElement("span");
    estimateLabel.textContent = "Estimated potential";
    const estimateValue = document.createElement("strong");
    estimateValue.textContent = item.estimate || "Impact to be confirmed";
    estimate.append(estimateLabel, estimateValue);
    const button = document.createElement("button");
    button.className = "action-button";
    button.type = "button";
    button.textContent = item.completed ? "Logged ✓" : "Mark done";
    button.disabled = Boolean(item.completed);
    if (!item.completed) button.addEventListener("click", () => saveAction(item.id));
    card.append(top, title, meta, estimate, button);
    grid.append(card);
  });
  const highlightId = new URLSearchParams(location.search).get("highlight");
  if (highlightId) {
    const target = document.getElementById(`action-${CSS.escape(highlightId)}`);
    if (target) {
      target.classList.add("focus-pulse");
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
}

function renderImpact(data) {
  const impact = data.impact || { energy: 0, water: 0, waste: 0, completed: 0, goalProgress: 0 };
  const completed = (data.actions || []).filter((item) => item.completed);
  $("#impactEnergy").innerHTML = `${formatNumber.format(impact.energy || 0)} <small>kWh</small>`;
  $("#impactWater").innerHTML = `${formatNumber.format(impact.water || 0)} <small>L</small>`;
  $("#impactWaste").innerHTML = `${formatNumber.format(impact.waste || 0)} <small>kg</small>`;
  $("#completedCount").textContent = impact.completed || 0;
  $("#goalPercent").textContent = `${impact.goalProgress || 0}%`;
  $("#goalBar").style.width = `${impact.goalProgress || 0}%`;
  const list = $("#completedActionList");
  list.replaceChildren();
  if (!completed.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.innerHTML = "No actions logged yet. <a href='actions.html'>Choose a first action →</a>";
    list.append(empty);
    return;
  }
  completed.forEach((item) => {
    const row = document.createElement("article");
    row.className = "completed-row";
    const icon = document.createElement("span");
    icon.className = `task-card-icon ${categoryClass(item.category)}`;
    icon.textContent = "✓";
    const copy = document.createElement("div");
    copy.className = "completed-copy";
    const title = document.createElement("strong");
    title.textContent = item.title;
    const meta = document.createElement("small");
    meta.textContent = `${categoryNames[item.category] || "Campus"} · ${item.building || "Campus"}`;
    copy.append(title, meta);
    const estimate = document.createElement("span");
    estimate.className = "completed-estimate";
    estimate.textContent = item.estimate || "Potential logged";
    row.append(icon, copy, estimate);
    list.append(row);
  });
}

function renderPage(data) {
  focusedData = data;
  connection(true, data.storage);
  if (pageType === "insights") renderInsights(data);
  if (pageType === "actions") renderActions(data);
  if (pageType === "impact") renderImpact(data);
}

async function loadPage() {
  const building = pageType === "insights" ? $("#focusBuilding").value : "all";
  try {
    const data = await getDashboard(building);
    renderPage(data);
    if (pageType === "insights") {
      const url = new URL(location.href);
      if (building === "all") url.searchParams.delete("building");
      else url.searchParams.set("building", building);
      history.replaceState(null, "", `${url.pathname}${url.search}`);
    }
  } catch (error) {
    connection(false);
    const target = pageType === "insights" ? $("#insightGrid") : pageType === "actions" ? $("#actionGrid") : $("#completedActionList");
    target.replaceChildren();
    const message = document.createElement("div");
    message.className = "empty-state";
    message.textContent = error.message || "The dashboard could not load. Start the local server and retry.";
    target.append(message);
  }
}

async function saveAction(id) {
  const button = document.querySelector(`#action-${CSS.escape(id)} .action-button`);
  if (button) button.disabled = true;
  try {
    await completeAction(id);
    const message = $("#focusMessage");
    if (message) {
      message.hidden = false;
      message.textContent = "Action saved. Its estimated impact has been added to the impact dashboard.";
    }
    await loadPage();
  } catch (error) {
    const message = $("#focusMessage");
    if (message) {
      message.hidden = false;
      message.classList.add("error");
      message.textContent = error.message || "Could not save that action.";
    }
    if (button) button.disabled = false;
  }
}

if (pageType === "insights") {
  const requested = new URLSearchParams(location.search).get("building");
  if (["all", ...Object.keys(buildingNames)].includes(requested)) $("#focusBuilding").value = requested;
  $("#focusBuilding").addEventListener("change", loadPage);
  $("#focusRefresh").addEventListener("click", loadPage);
  ["#insightCategory", "#insightPriority"].forEach((selector) => $(selector).addEventListener("change", () => renderInsights(focusedData || { insights: [] })));
  $("#insightSearch").addEventListener("input", () => renderInsights(focusedData || { insights: [] }));
  $("#clearInsightFilters").addEventListener("click", () => {
    $("#insightCategory").value = "all";
    $("#insightPriority").value = "all";
    $("#insightSearch").value = "";
    renderInsights(focusedData || { insights: [] });
  });
}
if (pageType === "actions") {
  ["#actionCategory", "#actionState", "#actionBuilding"].forEach((selector) => $(selector).addEventListener("change", loadPage));
}
loadPage();

