/* Mail Tracker (personal). AGPL-3.0. Based on github.com/samrathreddy/mail-tracker by Samrath Reddy. Gmail selectors from gmail.js (MIT). */
"use strict";
(() => {
  // extension/src/shared/urls.ts
  function hostOf(url) {
    try {
      return new URL(url).host.toLowerCase();
    } catch {
      return null;
    }
  }

  // extension/src/shared/settings.ts
  var DEFAULT_SETTINGS = {
    workerUrl: "",
    password: "",
    trackingBase: "",
    pastTrackingHosts: [],
    trackByDefault: true,
    trackClicksByDefault: false,
    notifications: true,
    notifyUncertain: false
  };
  var LOCAL_HOSTS = /* @__PURE__ */ new Set(["127.0.0.1", "localhost", "[::1]"]);
  function checkBase(value) {
    let u;
    try {
      u = new URL(value);
    } catch {
      return "Enter a full address starting with https://";
    }
    if (u.protocol === "http:" && !LOCAL_HOSTS.has(u.hostname)) return "Use https:// (http is only allowed for a local Worker on this computer).";
    if (u.protocol !== "https:" && u.protocol !== "http:") return "Use an https:// address.";
    if (u.pathname !== "/" || u.search || u.hash) return "Enter only the address, without a path (e.g. https://mail-tracker.you.workers.dev).";
    return null;
  }
  function origin(value) {
    return new URL(value).origin;
  }
  function validateSettings(input2) {
    const errors = {};
    const s = { ...DEFAULT_SETTINGS, ...input2, pastTrackingHosts: [...input2.pastTrackingHosts || []] };
    s.workerUrl = s.workerUrl.trim();
    s.trackingBase = (s.trackingBase || "").trim();
    if (s.workerUrl) {
      const e = checkBase(s.workerUrl);
      if (e) errors.workerUrl = e;
      else s.workerUrl = origin(s.workerUrl);
      if (!s.password) errors.password = "Enter the password you chose when deploying.";
    }
    if (!s.trackingBase && !errors.workerUrl) s.trackingBase = s.workerUrl;
    else if (s.trackingBase) {
      const e = checkBase(s.trackingBase);
      if (e) errors.trackingBase = e;
      else s.trackingBase = origin(s.trackingBase);
    }
    return { settings: s, errors };
  }
  function applySettingsUpdate(current2, update) {
    const next = validateSettings({ ...current2, ...update }).settings;
    const oldHosts = [hostOf(current2.trackingBase), hostOf(current2.workerUrl)].filter((h) => !!h);
    const past = new Set(next.pastTrackingHosts);
    for (const h of oldHosts) past.add(h);
    const active = hostOf(next.trackingBase);
    if (active) past.delete(active);
    next.pastTrackingHosts = [...past];
    return next;
  }

  // extension/src/ui/options.ts
  var ask = (r) => chrome.runtime.sendMessage(r);
  var form = document.getElementById("form");
  var TEXT = ["workerUrl", "password", "trackingBase"];
  var BOOL = ["trackByDefault", "trackClicksByDefault", "notifications", "notifyUncertain"];
  var current = { ...DEFAULT_SETTINGS };
  function input(name) {
    return form.elements.namedItem(name);
  }
  function fill(s) {
    input("workerUrl").value = s.workerUrl;
    input("password").value = s.password;
    input("trackingBase").value = s.trackingBase && s.trackingBase !== s.workerUrl ? s.trackingBase : "";
    for (const k of BOOL) input(k).checked = s[k];
    document.getElementById("pastHosts").textContent = s.pastTrackingHosts.length ? `Still recognised from before: ${s.pastTrackingHosts.join(", ")}` : "";
  }
  function read() {
    const v = { ...current };
    for (const k of TEXT) v[k] = input(k).value.trim();
    for (const k of BOOL) v[k] = input(k).checked;
    return v;
  }
  function showErrors(errors) {
    for (const k of TEXT) {
      const f = document.getElementById(`f-${k}`);
      const msg = errors[k] || "";
      f.classList.toggle("bad", !!msg);
      f.querySelector(".err").textContent = msg;
      input(k).setAttribute("aria-invalid", String(!!msg));
    }
  }
  async function save() {
    const v = read();
    const { errors } = validateSettings(v);
    showErrors(errors);
    if (Object.keys(errors).length) return false;
    const next = applySettingsUpdate(current, v);
    await chrome.storage.local.set({ settings: next });
    current = next;
    fill(current);
    const saved = document.getElementById("saved");
    saved.textContent = "Saved";
    setTimeout(() => saved.textContent = "", 2500);
    return true;
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void save();
  });
  document.getElementById("test").addEventListener("click", async () => {
    const out = document.getElementById("testResult");
    out.className = "small";
    out.textContent = "Checking\u2026";
    if (!await save()) {
      out.textContent = "";
      return;
    }
    const r = await ask({ t: "testConnection" });
    out.className = `small ${r.ok ? "ok" : "bad"}`;
    out.textContent = r.ok ? `Connected (Worker ${r.version}, ${r.plan} plan).` : r.message;
  });
  void chrome.storage.local.get("settings").then((got) => {
    current = { ...DEFAULT_SETTINGS, ...got.settings || {} };
    fill(current);
  });
})();
