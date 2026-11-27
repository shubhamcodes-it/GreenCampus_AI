/* Firebase adapter for the static Firebase Hosting build. The Python/SQLite API
   remains available when no Firebase project config has been added. */
(() => {
  const cfg = window.GreenCampusFirebaseConfig || {};
  const fields = ["apiKey", "authDomain", "projectId", "appId"];
  const configured = fields.every((key) => typeof cfg[key] === "string"
    && cfg[key].trim() && !cfg[key].startsWith("YOUR_"));
  window.GreenCampusFirebaseConfigured = configured;
  window.GreenCampusFirebase = null;
  if (!configured) {
    window.GreenCampusFirebaseReady = Promise.resolve(null);
    return;
  }

  const SDK = "https://www.gstatic.com/firebasejs/13.4.0/";
  const BUILDINGS = {
    library: { name: "Main library", energyTarget: 343, waterTarget: 4457, metered: true },
    science: { name: "Science block", energyTarget: 420, waterTarget: 4913, metered: true },
    residence: { name: "Residence hall", energyTarget: 290, waterTarget: 3478, metered: true },
    commons: { name: "Student commons", energyTarget: 155, waterTarget: 2450, metered: false }
  };
  const ACTIONS = [
    { id: "water", title: "Inspect the library’s overnight water use", category: "water", building: "Main library", detail: "Facilities check", estimate: "~3,200 L / week", potentialEnergy: 0, potentialWater: 3200, potentialWaste: 0 },
    { id: "energy", title: "Switch off idle lab equipment after 9 PM", category: "energy", building: "Science block", detail: "Energy action", estimate: "~45 kWh / day", potentialEnergy: 45, potentialWater: 0, potentialWaste: 0 },
    { id: "waste", title: "Refresh recycling labels in the commons", category: "waste", building: "Student commons", detail: "Waste action", estimate: "~18 kg / week", potentialEnergy: 0, potentialWater: 0, potentialWaste: 18 }
  ];
  const CAMPUS = "northview";
  const dateAt = (offset = 0) => {
    const day = new Date();
    day.setHours(12, 0, 0, 0);
    day.setDate(day.getDate() + offset);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  };
  const timestampText = (value) => {
    if (value?.toDate) return value.toDate().toISOString();
    if (value instanceof Date) return value.toISOString();
    return value || new Date().toISOString();
  };
  const errorText = (error) => {
    const messages = {
      "auth/email-already-in-use": "An account with this email already exists. Sign in instead.",
      "auth/invalid-credential": "Email or password is incorrect.",
      "auth/user-not-found": "No account was found for that email.",
      "auth/wrong-password": "Email or password is incorrect.",
      "auth/invalid-email": "Enter a valid email address.",
      "auth/weak-password": "Choose a stronger password with at least 10 characters.",
      "auth/too-many-requests": "Too many attempts. Wait a little and try again.",
      "auth/network-request-failed": "Could not reach Firebase. Check your internet connection and try again.",
      "permission-denied": "Sign in to save campus data, or check the Firestore rules deployment.",
      "firestore/permission-denied": "Sign in to save campus data, or check the Firestore rules deployment."
    };
    return messages[error?.code] || error?.message || "Firebase could not complete that request.";
  };

  async function initialize() {
    const [appSdk, authSdk, dbSdk] = await Promise.all([
      import(`${SDK}firebase-app.js`), import(`${SDK}firebase-auth.js`), import(`${SDK}firebase-firestore.js`)
    ]);
    const app = appSdk.initializeApp(cfg);
    const auth = authSdk.getAuth(app);
    const db = dbSdk.getFirestore(app);
    const { serverTimestamp } = dbSdk;
    const campusRef = (name) => dbSdk.collection(db, "campuses", CAMPUS, name);
    const currentUser = () => auth.currentUser;
    let authSettled;
    const authReady = new Promise((resolve) => { authSettled = resolve; });
    authSdk.onAuthStateChanged(auth, () => { authSettled(); });

    const userRef = (user) => dbSdk.doc(db, "users", user.uid);
    async function ensureProfile(user, name) {
      const ref = userRef(user);
      const snapshot = await dbSdk.getDoc(ref);
      const displayName = (name || user.displayName || user.email?.split("@")[0] || "Campus member").trim();
      if (!snapshot.exists()) {
        await dbSdk.setDoc(ref, {
          name: displayName, email: user.email, campusId: CAMPUS, createdAt: serverTimestamp()
        });
      }
      await ensureSeed(user.uid);
    }

    function seedRows() {
      const samples = {
        energy: { library: [392, 384, 376, 398, 388, 391, 418], science: [432, 428, 435, 439, 422, 428, 512], residence: [358, 350, 362, 355, 349, 357, 354] },
        water: { library: [5200, 5100, 5050, 5180, 5150, 5210, 6460], science: [7050, 6980, 7100, 7020, 7140, 7010, 7120], residence: [4950, 5030, 4990, 5100, 5160, 5120, 5040] }
      };
      const readings = [];
      Object.entries(samples).forEach(([metric, buildings]) => Object.entries(buildings).forEach(([building, values]) => {
        values.forEach((value, index) => {
          const date = dateAt(index - 6);
          readings.push({ id: `${building}_${metric}_${date}`, building, metric, date, value, recordedAt: serverTimestamp() });
        });
      }));
      const audits = [["library", 100, 72], ["science", 100, 68], ["residence", 100, 74], ["commons", 100, 74]]
        .map(([building, totalItems, correctlySorted]) => ({ id: `seed_${building}`, building, totalItems, correctlySorted, note: "Sample audit", at: serverTimestamp() }));
      return { readings, audits };
    }

    async function ensureSeed(uid) {
      const marker = dbSdk.doc(db, "campuses", CAMPUS, "meta", "seed-v1");
      const seed = seedRows();
      await dbSdk.runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(marker);
        if (snapshot.exists()) return;
        transaction.set(marker, { version: 1, createdAt: serverTimestamp() });
        seed.readings.forEach((reading) => {
          const { id, ...data } = reading;
          transaction.set(dbSdk.doc(db, "campuses", CAMPUS, "readings", id), data);
        });
        seed.audits.forEach((audit) => {
          const { id, ...data } = audit;
          transaction.set(dbSdk.doc(db, "campuses", CAMPUS, "audits", id), data);
        });
      });
    }

    const baseline = () => {
      const seed = seedRows();
      return {
        readings: seed.readings,
        audits: seed.audits.map((row) => ({ ...row, at: new Date().toISOString() })),
        reports: [], actions: ACTIONS.map((action) => ({ ...action, completed: false }))
      };
    };

    function median(values) {
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    }

    function dashboard(state, selected) {
      if (selected !== "all" && !BUILDINGS[selected]) throw new Error("Choose a valid campus building.");
      const metered = selected === "all" ? Object.keys(BUILDINGS).filter((id) => BUILDINGS[id].metered) : (BUILDINGS[selected].metered ? [selected] : []);
      const auditBuildings = selected === "all" ? Object.keys(BUILDINGS) : [selected];
      const latest = {};
      const current = { energy: 0, water: 0 };
      const targets = { energy: 0, water: 0 };
      metered.forEach((building) => ["energy", "water"].forEach((metric) => {
        const rows = state.readings.filter((row) => row.building === building && row.metric === metric).sort((a, b) => b.date.localeCompare(a.date));
        if (!rows.length) return;
        latest[`${building}:${metric}`] = rows[0];
        current[metric] += Number(rows[0].value) || 0;
        targets[metric] += BUILDINGS[building][`${metric}Target`];
      }));
      const latestAudits = auditBuildings.map((building) => state.audits.filter((audit) => audit.building === building).sort((a, b) => timestampText(b.at).localeCompare(timestampText(a.at)))[0]).filter(Boolean);
      const totalItems = latestAudits.reduce((sum, audit) => sum + audit.totalItems, 0);
      const correctItems = latestAudits.reduce((sum, audit) => sum + audit.correctlySorted, 0);
      const latestAuditAt = latestAudits.map((audit) => timestampText(audit.at)).sort().at(-1) || null;
      const wasteSorted = totalItems ? Math.round(100 * correctItems / totalItems) : 0;
      const energyScore = current.energy ? Math.max(0, Math.min(100, Math.round(100 * targets.energy / current.energy))) : 0;
      const waterScore = current.water ? Math.max(0, Math.min(100, Math.round(100 * targets.water / current.water))) : 0;
      const wasteScore = wasteSorted ? Math.max(0, Math.min(100, Math.round(100 * wasteSorted / 87))) : 0;
      const days = Array.from({ length: 7 }, (_, index) => dateAt(index - 6));
      const history = {};
      ["energy", "water"].forEach((metric) => {
        history[metric] = Object.fromEntries(days.map((date) => [date, state.readings.filter((row) => row.metric === metric && metered.includes(row.building) && row.date === date).reduce((sum, row) => sum + Number(row.value), 0)]));
      });
      const weekly = (metric) => days.map((date) => ({ date, label: new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(new Date(`${date}T12:00:00`)), value: Math.round(history[metric][date]) }));
      const weeklyEnergy = weekly("energy");
      const weeklyWater = weekly("water");
      const change = (metric) => {
        const prior = days.slice(0, 6).map((day) => history[metric][day]).filter((value) => value > 0);
        const average = prior.length ? prior.reduce((sum, value) => sum + value, 0) / prior.length : 0;
        return average ? Math.round((current[metric] - average) / average * 1000) / 10 : 0;
      };
      const insights = [];
      const focusBuildings = selected === "all" ? Object.keys(BUILDINGS) : [selected];
      focusBuildings.forEach((building) => {
        if (!BUILDINGS[building].metered) return;
        ["energy", "water"].forEach((metric) => {
          const reading = latest[`${building}:${metric}`];
          if (!reading) return;
          const previous = state.readings.filter((row) => row.building === building && row.metric === metric && row.date < reading.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7).map((row) => row.value);
          if (previous.length < 3) return;
          const delta = (reading.value - median(previous)) / median(previous);
          if (delta <= (metric === "water" ? .20 : .15)) return;
          const water = metric === "water";
          insights.push({ id: `anomaly-${building}-${metric}`, category: metric, building: BUILDINGS[building].name,
            title: water ? "Unusual water use detected" : "Energy use is above its usual level",
            description: `Today's reading is ${Math.round(delta * 100)}% above this building’s recent median. ${water ? "Check for a running fixture or leak." : "Review after-hours equipment use."}`,
            severity: delta >= .23 ? "high" : "medium", severityLabel: delta >= .23 ? "High priority" : "Review",
            potential: water ? "~3,200 L / week" : "~45 kWh / day", actionId: water ? "water" : "energy", kind: "anomaly" });
        });
      });
      if (totalItems && wasteSorted < 78) insights.push({ id: "waste-audit-opportunity", category: "waste", building: "Campus waste audits", title: "Recycling contamination can be reduced",
        description: `Recent audits show ${100 - wasteSorted}% of sampled items were placed in the wrong stream. Clearer bin labels may help.`,
        severity: "opportunity", severityLabel: "Opportunity", potential: "~18 kg / week", actionId: "waste", kind: "audit" });
      state.reports.filter((report) => report.status === "open").slice().reverse().forEach((report) => insights.push({
        id: `report-${report.id}`, category: report.type.toLowerCase(), building: BUILDINGS[report.building].name,
        title: "New campus report received", description: report.description, severity: "report", severityLabel: "Student report", potential: "Queued for review", actionId: null, kind: "report"
      }));
      const filtered = selected === "all" ? insights : insights.filter((item) => item.building === BUILDINGS[selected].name || (item.category === "waste" && item.building === "Campus waste audits"));
      const priority = { high: 0, medium: 1, opportunity: 2, report: 3 };
      filtered.sort((a, b) => (priority[a.severity] ?? 4) - (priority[b.severity] ?? 4));
      const actions = state.actions;
      const completed = actions.filter((action) => action.completed);
      const impact = {
        energy: completed.reduce((sum, item) => sum + item.potentialEnergy, 0),
        water: completed.reduce((sum, item) => sum + item.potentialWater, 0),
        waste: completed.reduce((sum, item) => sum + item.potentialWaste, 0),
        completed: completed.length,
        goalProgress: Math.min(100, Math.round(completed.length / 5 * 100))
      };
      return {
        storage: "firebase", building: selected, buildingName: selected === "all" ? "All buildings" : BUILDINGS[selected].name,
        metrics: { score: Math.round((energyScore + waterScore + wasteScore) / 3), energy: Math.round(current.energy), water: Math.round(current.water), wasteSorted, energyScore, waterScore, wasteScore, energyChange: change("energy"), waterChange: change("water") },
        weeklyEnergy, weeklyEnergyTotal: weeklyEnergy.reduce((sum, row) => sum + row.value, 0),
        weeklyWater, weeklyWaterTotal: weeklyWater.reduce((sum, row) => sum + row.value, 0),
        wasteDetail: { totalItems, correctlySorted: correctItems, contaminated: totalItems - correctItems, auditCount: latestAudits.length, latestAuditAt },
        insights: filtered.slice(0, 100), actions, impact,
        sourceCounts: { energyReadings: state.readings.filter((row) => row.metric === "energy").length, waterReadings: state.readings.filter((row) => row.metric === "water").length, wasteAudits: state.audits.length, reports: state.reports.length }
      };
    }

    async function cloudDashboard(selected) {
      await authReady;
      const user = currentUser();
      if (!user) {
        const preview = dashboard(baseline(), selected);
        preview.storage = "firebase-preview";
        return preview;
      }
      await ensureSeed(user.uid);
      const from = dateAt(-13);
      const readingsRef = campusRef("readings");
      const auditsRef = campusRef("audits");
      const reportsRef = dbSdk.collection(db, "users", user.uid, "reports");
      const readRequests = [
        dbSdk.getDocs(dbSdk.query(readingsRef, dbSdk.where("date", ">=", from))),
        dbSdk.getDocs(auditsRef),
        dbSdk.getCountFromServer(dbSdk.collection(db, "campuses", CAMPUS, "readings")),
        dbSdk.getCountFromServer(dbSdk.collection(db, "campuses", CAMPUS, "audits"))
      ];
      if (user) {
        readRequests.push(dbSdk.getDocs(dbSdk.query(reportsRef, dbSdk.orderBy("createdAt", "desc"), dbSdk.limit(100))));
        readRequests.push(...ACTIONS.map((action) => dbSdk.getDoc(dbSdk.doc(db, "campuses", CAMPUS, "completions", `${user.uid}_${action.id}`))));
        readRequests.push(dbSdk.getCountFromServer(reportsRef));
      }
      const results = await Promise.all(readRequests);
      const [readingSnapshot, auditSnapshot, readingCount, auditCount] = results;
      const reportsSnapshot = user ? results[4] : { docs: [] };
      const completionStart = user ? 5 : 4;
      const completions = user ? ACTIONS.map((action, index) => results[completionStart + index].exists()) : ACTIONS.map(() => false);
      const reportCount = user ? results[completionStart + ACTIONS.length].data().count : 0;
      const state = {
        readings: readingSnapshot.docs.map((item) => ({ id: item.id, ...item.data() })),
        audits: auditSnapshot.docs.map((item) => ({ id: item.id, ...item.data(), at: timestampText(item.data().at) })),
        reports: reportsSnapshot.docs.map((item) => ({ id: item.id, ...item.data(), at: timestampText(item.data().createdAt) })),
        actions: ACTIONS.map((action, index) => ({ ...action, completed: completions[index] }))
      };
      const result = dashboard(state, selected);
      result.sourceCounts = { energyReadings: readingCount.data().count, waterReadings: readingCount.data().count, wasteAudits: auditCount.data().count, reports: reportCount };
      const energyCount = await dbSdk.getCountFromServer(dbSdk.query(readingsRef, dbSdk.where("metric", "==", "energy")));
      const waterCount = await dbSdk.getCountFromServer(dbSdk.query(readingsRef, dbSdk.where("metric", "==", "water")));
      result.sourceCounts.energyReadings = energyCount.data().count;
      result.sourceCounts.waterReadings = waterCount.data().count;
      return result;
    }

    async function api(path, options = {}) {
      const method = (options.method || "GET").toUpperCase();
      if (method === "GET" && path === "/api/session") {
        await authReady;
        const user = currentUser();
        return { user: user ? { id: user.uid, name: user.displayName || user.email?.split("@")[0] || "Campus member", email: user.email } : null };
      }
      if (method === "GET" && path === "/api/health") return { status: "ok", app: "Green Campus AI", storage: "firebase" };
      if (method === "GET" && path.startsWith("/api/dashboard")) {
        const selected = new URLSearchParams(path.split("?")[1] || "").get("building") || "all";
        return cloudDashboard(selected);
      }
      let body = {};
      try { body = JSON.parse(options.body || "{}"); } catch { throw new Error("Enter valid form data and try again."); }
      if (method === "POST" && path === "/api/auth/signup") return signup(body);
      if (method === "POST" && path === "/api/auth/login") return login(body);
      if (method === "POST" && path === "/api/auth/logout") {
        await authSdk.signOut(auth);
        return { ok: true };
      }
      const user = currentUser();
      if (!user) throw new Error("Sign in to save or complete campus actions.");
      if (method === "POST" && path === "/api/reports") {
        const type = String(body.type || "");
        const building = String(body.building || "");
        const description = String(body.description || "").trim();
        if (!["Energy", "Water", "Waste"].includes(type) || !BUILDINGS[building] || description.length < 5 || description.length > 500) throw new Error("Check the issue type, building, and description.");
        const saved = await dbSdk.addDoc(dbSdk.collection(db, "users", user.uid, "reports"), { type, building, description, status: "open", createdAt: serverTimestamp() });
        return { ok: true, id: saved.id };
      }
      if (method === "POST" && path === "/api/readings") {
        const metric = String(body.metric || "").toLowerCase();
        const building = String(body.building || "");
        const value = Number(body.value);
        const max = metric === "energy" ? 100000 : 1000000;
        if (!["energy", "water"].includes(metric) || !BUILDINGS[building]?.metered || !Number.isFinite(value) || value <= 0 || value > max) throw new Error("Choose a metered building and enter a valid reading.");
        const date = dateAt();
        await dbSdk.setDoc(dbSdk.doc(db, "campuses", CAMPUS, "readings", `${building}_${metric}_${date}`), { building, metric, date, value, recordedAt: serverTimestamp() });
        return { ok: true, message: "Daily reading saved" };
      }
      if (method === "POST" && path === "/api/waste-audits") {
        const building = String(body.building || "");
        const totalItems = Number(body.totalItems);
        const correctlySorted = Number(body.correctlySorted);
        const note = String(body.note || "").trim().slice(0, 300);
        if (!BUILDINGS[building] || !Number.isInteger(totalItems) || totalItems < 1 || totalItems > 10000 || !Number.isInteger(correctlySorted) || correctlySorted < 0 || correctlySorted > totalItems) throw new Error("Enter valid audit counts and choose a building.");
        const saved = await dbSdk.addDoc(campusRef("audits"), { building, totalItems, correctlySorted, note, at: serverTimestamp() });
        return { ok: true, id: saved.id, message: "Waste audit saved" };
      }
      const match = path.match(/^\/api\/actions\/([^/]+)\/complete$/);
      if (method === "POST" && match) {
        const actionId = decodeURIComponent(match[1]);
        if (!ACTIONS.some((action) => action.id === actionId)) throw new Error("Action not found.");
        await dbSdk.setDoc(dbSdk.doc(db, "campuses", CAMPUS, "completions", `${user.uid}_${actionId}`), { uid: user.uid, actionId, completedAt: serverTimestamp() });
        return { ok: true };
      }
      throw new Error("Firebase route not found.");
    }

    async function signup(data) {
      const name = String(data.name || "").trim().replace(/\s+/g, " ");
      const email = String(data.email || "").trim().toLowerCase();
      const password = String(data.password || "");
      if (name.length < 2 || name.length > 80) throw new Error("Enter your name (2 to 80 characters).");
      if (password.length < 10 || password.length > 128) throw new Error("Use a password between 10 and 128 characters.");
      const result = await authSdk.createUserWithEmailAndPassword(auth, email, password);
      await authSdk.updateProfile(result.user, { displayName: name });
      await ensureProfile(result.user, name);
      return { ok: true, user: { id: result.user.uid, name, email: result.user.email } };
    }
    async function login(data) {
      const result = await authSdk.signInWithEmailAndPassword(auth, String(data.email || "").trim().toLowerCase(), String(data.password || ""));
      await ensureProfile(result.user);
      return { ok: true, user: { id: result.user.uid, name: result.user.displayName || result.user.email?.split("@")[0], email: result.user.email } };
    }
    async function resetPassword(email) {
      const value = String(email || "").trim();
      if (!value) throw new Error("Enter your email address first.");
      await authSdk.sendPasswordResetEmail(auth, value);
      return { ok: true };
    }

    return { api, resetPassword, errorText, db, auth };
  }

  window.GreenCampusFirebaseReady = initialize()
    .then((adapter) => { window.GreenCampusFirebase = adapter; return adapter; })
    .catch((error) => {
      console.error("Firebase initialization failed:", error);
      window.GreenCampusFirebaseError = error;
      return null;
    });
  window.GreenCampusFirebaseErrorText = (error) => errorText(error);
})();

