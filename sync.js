// Keeps the plan in step with the database. Changes made offline wait here until they can be sent.
const Sync = (() => {
  const CODE = "relearn-bio-sync-code", PENDING = "relearn-bio-pending";
  const cfg = () => window.SYNC_CONFIG || {};
  const get = k => { try { return localStorage.getItem(k) } catch (e) { return null } };
  const set = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch (e) {} };
  let app, rev = null, busy = false, again = false, timer = null, refreshed = false;

  async function call(name, args) {
    const r = await fetch(`${cfg().url}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: cfg().key, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    if (r.ok) return r.json();
    const body = await r.json().catch(() => ({}));
    const e = new Error(body.message || "HTTP " + r.status);
    e.badCode = body.code === "28000";
    e.missing = body.code === "PGRST202" || r.status === 404; // sync-setup.sql has not been run yet
    throw e;
  }

  const GONE = "This link no longer works. Link this device again from ⋯ › Sync and devices.";
  // only forget the link if it is still the one that failed (another action may have replaced it)
  function lost(e, used) {
    if (e.badCode && get(CODE) === used) { set(CODE, null); set(PENDING, null); rev = null; refreshed = false; app.status(GONE, true) }
    throw e;
  }
  const site = () => cfg().site || location.origin + location.pathname;

  const time = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const send = (code, state, edited) =>
    call("plan_put", { code, new_state: state, new_digest: app.digest(), edited });
  const adopt = res => { rev = res.rev; if (res.state) app.apply(res.state) };

  async function step(code) {
    const waiting = get(PENDING);
    if (waiting) {
      const p = JSON.parse(waiting);
      const res = await send(code, p.state, p.editedAt);
      if (get(PENDING) !== waiting) { again = true; return }
      set(PENDING, null);
      if (res.ok) { rev = res.rev; refreshed = true } else adopt(res);
      return;
    }
    const res = await call("plan_get", { code });
    if (get(PENDING)) { again = true; return }
    if (!res.state) {
      // empty database: upload this device's plan, unless it has nothing in it yet
      if (!app.isFresh()) { set(PENDING, JSON.stringify({ state: app.state(), editedAt: new Date().toISOString() })); again = true }
      return;
    }
    if (res.rev !== rev) adopt(res);
    if (!refreshed) {
      // once per visit, so reminders follow today's schedule
      const put = await send(code, app.state(), res.editedAt);
      if (put.ok) rev = put.rev;
      refreshed = true;
    }
  }

  async function run() {
    const code = get(CODE);
    if (!code || !cfg().url) return;
    if (busy) { again = true; return }
    busy = true;
    try {
      do { again = false; await step(code) } while (again);
      app.status(get(PENDING) ? "Saved on this device" : rev ? "Synced " + time() : "Connected. Nothing to upload from this device yet.");
    } catch (e) {
      if (e.badCode) { if (get(CODE) === code) { set(CODE, null); set(PENDING, null); rev = null; refreshed = false; app.status(GONE, true) } }
      else app.status("Can't sync right now. Saved on this device.");
    } finally { busy = false }
  }

  const idle = () => app.status(get(CODE) || !cfg().url ? "Saved on this device" : "Not synced. Link this device from ⋯ › Sync and devices.");

  // The private link carries the key after "#", which is never sent to the web server.
  function join(key) {
    if (get(CODE) === key) return;
    // joining: what is already in the database wins over this device
    set(PENDING, null);
    set(CODE, key);
    rev = null; refreshed = false;
  }
  function takeLink() {
    const m = location.hash.match(/^#key=([A-Za-z0-9]+)$/);
    if (!m) return false;
    history.replaceState(null, "", location.pathname + location.search);
    join(m[1]);
    return true;
  }

  return {
    start(hooks) {
      app = hooks;
      takeLink();
      idle();
      run();
      // the app has no address bar, so the link can also be pasted onto the page
      document.addEventListener("paste", e => {
        if (e.target.closest && e.target.closest("input, textarea")) return;
        const m = (e.clipboardData?.getData("text") || "").trim().match(/#key=([A-Za-z0-9]+)$/);
        if (m) { join(m[1]); app.status("Connecting…"); run() }
      });
      window.addEventListener("hashchange", () => { if (takeLink()) run() });
      setInterval(() => { if (!document.hidden) run() }, 30000);
      document.addEventListener("visibilitychange", () => { if (!document.hidden) run() });
      window.addEventListener("online", run);
    },
    changed() {
      if (!get(CODE) || !app) return;
      set(PENDING, JSON.stringify({ state: app.state(), editedAt: new Date().toISOString() }));
      clearTimeout(timer);
      timer = setTimeout(run, 700);
    },
    refresh() { idle(); return run() },
    linked: () => !!get(CODE),
    link: () => get(CODE) ? site() + "#key=" + get(CODE) : null,
    // the Sync and devices pop-up
    async pairStart() { const c = get(CODE); try { return await call("pair_start", { code: c }) } catch (e) { lost(e, c) } },
    pairCancel() { const c = get(CODE); if (c) call("pair_cancel", { code: c }).catch(() => {}) },
    async pairClaim(pin) {
      const res = await call("pair_claim", { pin });
      if (res.ok) { join(res.code); app.status("Connecting…"); await run() }
      return res;
    },
    async rekey() {
      const c = get(CODE);
      try { const res = await call("plan_rekey", { code: c }); if (get(CODE) === c) set(CODE, res.code); return res }
      catch (e) { lost(e, c) }
    },
    useKey(key) { join(key); app.status("Connecting…"); return run() },
    unlink() { set(CODE, null); set(PENDING, null); rev = null; refreshed = false; idle() },
  };
})();
