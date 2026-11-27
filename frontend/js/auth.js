(() => {
  const jsonHeaders = { "Content-Type": "application/json" };
  const initials = (name = "") => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase() || "GC";

  async function request(url, options = {}) {
    if (window.GreenCampusFirebaseConfigured) {
      const cloud = await window.GreenCampusFirebaseReady;
      if (!cloud) throw new Error(window.GreenCampusFirebaseErrorText?.(window.GreenCampusFirebaseError) || "Firebase could not start. Check js/firebase-config.js and your internet connection.");
      try { return await cloud.api(url, options); }
      catch (error) { throw new Error(cloud.errorText(error)); }
    }
    let response;
    try { response = await fetch(url, { credentials: "same-origin", ...options }); }
    catch { throw new Error("Can't reach the local server. Start Green Campus AI, then try again."); }
    let body = {};
    try { body = await response.json(); } catch { /* the API returned no JSON */ }
    if (!response.ok) throw new Error(body.error || "Something went wrong. Please try again.");
    return body;
  }

  function setAccount(user) {
    document.querySelectorAll(".topbar-right").forEach((bar) => {
      const entry = bar.querySelector("[data-auth-entry]");
      const avatar = bar.querySelector(".top-avatar");
      if (entry) entry.hidden = Boolean(user);
      if (avatar) {
        avatar.hidden = !user;
        if (user) {
          avatar.textContent = initials(user.name);
          avatar.title = `Signed in as ${user.name}`;
          avatar.setAttribute("aria-label", `Signed in as ${user.name}`);
        }
      }
      let signOut = bar.querySelector("[data-auth-signout]");
      if (user && !signOut) {
        signOut = document.createElement("button");
        signOut.type = "button";
        signOut.className = "auth-signout";
        signOut.dataset.authSignout = "";
        signOut.textContent = "Sign out";
        bar.append(signOut);
      }
      if (signOut) signOut.hidden = !user;
    });
    document.querySelectorAll(".profile-row").forEach((row) => {
      const avatar = row.querySelector(".avatar");
      const copy = row.querySelector("div:nth-child(2)");
      if (avatar) avatar.textContent = user ? initials(user.name) : "GC";
      if (copy) {
        const name = copy.querySelector("strong");
        const role = copy.querySelector("small");
        if (name) name.textContent = user ? user.name : "Campus guest";
        if (role) role.textContent = user ? "Campus member" : "Explore the workspace";
      }
    });
    document.querySelectorAll("[data-auth-signout]").forEach((button) => {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try { await request("/api/auth/logout", { method: "POST", headers: jsonHeaders, body: "{}" }); }
        catch { /* reload still clears this page if the local server is unavailable */ }
        finally { window.location.reload(); }
      }, { once: true });
    });
  }

  async function loadSession() {
    try {
      const data = await request("/api/session");
      setAccount(data.user || null);
      return data.user || null;
    } catch {
      setAccount(null);
      return null;
    }
  }

  function safeDestination() {
    const candidate = new URLSearchParams(window.location.search).get("next") || "index.html";
    const allowed = new Set(["index.html", "resources.html", "insights.html", "actions.html", "impact.html", "#overview"]);
    return allowed.has(candidate) ? candidate : "index.html";
  }

  function showError(message) {
    const error = document.getElementById("authError");
    if (!error) return;
    error.textContent = message;
    error.hidden = false;
  }

  function hideError() {
    const error = document.getElementById("authError");
    if (error) { error.textContent = ""; error.hidden = true; }
  }

  function bindPasswordToggles() {
    document.querySelectorAll("[data-password-toggle]").forEach((button) => {
      button.addEventListener("click", () => {
        const input = document.getElementById(button.dataset.passwordToggle);
        if (!input) return;
        const isVisible = input.type === "text";
        input.type = isVisible ? "password" : "text";
        button.textContent = isVisible ? "Show" : "Hide";
        button.setAttribute("aria-label", `${isVisible ? "Show" : "Hide"} password`);
      });
    });
  }

  function bindStrengthMeter() {
    const input = document.getElementById("password");
    const meter = document.getElementById("passwordStrength");
    if (!input || !meter) return;
    input.addEventListener("input", () => {
      const value = input.value;
      let score = 0;
      if (value.length >= 10) score++;
      if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
      if (/\d/.test(value)) score++;
      if (/[^a-zA-Z0-9]/.test(value)) score++;
      const levels = ["", "weak", "fair", "good", "strong"];
      meter.dataset.strength = levels[score];
      const labels = ["Use 10+ characters for a stronger password", "Add more characters for a stronger password", "Good start — add a number or symbol", "Looking good — one more variation helps", "Strong password"];
      meter.querySelector("span").textContent = labels[score];
    });
  }

  function bindAuthForm() {
    const page = document.body.dataset.authPage;
    const form = document.getElementById(page === "signup" ? "signupForm" : "loginForm");
    if (!form) return;
    const otherPage = page === "signup" ? "login.html" : "signup.html";
    const switchLink = document.querySelector(".auth-switch a");
    if (switchLink) switchLink.href = `${otherPage}?next=${encodeURIComponent(safeDestination())}`;
    bindPasswordToggles();
    bindStrengthMeter();
    form.querySelectorAll("input").forEach((input) => input.addEventListener("input", hideError));
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      hideError();
      if (!form.reportValidity()) return;
      const formData = new FormData(form);
      const payload = Object.fromEntries(formData.entries());
      if (page === "signup" && !formData.has("terms")) {
        showError("Please agree to use the campus workspace responsibly.");
        return;
      }
      const password = String(payload.password || "");
      if (page === "signup" && password !== String(payload.confirmPassword || "")) {
        showError("Those passwords don’t match yet.");
        document.getElementById("confirmPassword")?.focus();
        return;
      }
      if (page === "signup" && password.length < 10) {
        showError("Choose a password with at least 10 characters.");
        document.getElementById("password")?.focus();
        return;
      }
      const button = form.querySelector(".auth-submit");
      const label = button.querySelector("span");
      const initialLabel = label.textContent;
      button.disabled = true;
      label.textContent = page === "signup" ? "Creating account…" : "Signing in…";
      try {
        const route = page === "signup" ? "/api/auth/signup" : "/api/auth/login";
        await request(route, { method: "POST", headers: jsonHeaders, body: JSON.stringify(payload) });
        window.location.assign(safeDestination());
      } catch (error) {
        showError(error.message);
        button.disabled = false;
        label.textContent = initialLabel;
      }
    });
    document.getElementById("passwordHelp")?.addEventListener("click", (event) => {
      event.preventDefault();
      if (window.GreenCampusFirebaseConfigured) {
        (async () => {
          try {
            const cloud = await window.GreenCampusFirebaseReady;
            if (!cloud) throw new Error("Firebase could not start. Check js/firebase-config.js.");
            await cloud.resetPassword(document.getElementById("email")?.value || "");
            showError("Password reset email sent. Check your inbox.");
          } catch (error) {
            const cloud = window.GreenCampusFirebase;
            showError(cloud ? cloud.errorText(error) : error.message);
          }
        })();
      } else showError("Password reset is not enabled in the local workspace. Ask your campus workspace administrator to reset your account.");
    });
  }

  function init() {
    if (window.GreenCampusFirebaseConfigured) {
      const note = document.querySelector(".auth-note");
      if (note) note.innerHTML = "<span>♧</span> Your account is managed by Firebase Authentication.";
      const footer = document.querySelector(".auth-footer > span:last-child");
      if (footer) footer.innerHTML = "<i></i> Firebase campus workspace";
    }
    bindAuthForm();
    if (document.querySelector(".topbar-right")) loadSession();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

