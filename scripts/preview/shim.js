(() => {
  // Pulse preview shim: makes a captured Pulse build run from an artifact's static files.
  const PAGES = __PAGES__;
  // The folder this preview's files live in. Next reads its starting route from the address, so the address
  // becomes the app route ("/recovery") and a <base> keeps relative files loading from this folder.
  const here = location.href.replace(/[?#].*$/, "");
  const file = here.slice(here.lastIndexOf("/") + 1) || "index.html";
  const startKey = Object.keys(PAGES).find((k) => PAGES[k] === file);
  let base = here.slice(0, here.lastIndexOf("/") + 1);
  try {
    if (startKey) sessionStorage.setItem("pulse-preview-base", base);
    else base = sessionStorage.getItem("pulse-preview-base") || base;
  } catch {}
  const b = document.createElement("base");
  b.href = base;
  document.head.prepend(b);
  if (startKey) history.replaceState(history.state, "", startKey + location.hash);

  const route = (u) => {
    const url = new URL(u, location.href);
    if (url.origin !== location.origin) return null;
    // A route the app pushed ("/recovery") or a captured file ("recovery.html").
    let p = url.pathname;
    const file = Object.values(PAGES).find((f) => p.endsWith("/" + f));
    if (file) return { file, key: Object.keys(PAGES).find((k) => PAGES[k] === file) };
    const q = new URLSearchParams(url.search);
    q.delete("_rsc");
    const key = p + (q.toString() ? "?" + q : "");
    return PAGES[key] ? { file: PAGES[key], key } : PAGES[p] ? { file: PAGES[p], key: p } : { file: null, key };
  };

  const toast = (msg) => {
    const t = document.createElement("div");
    t.textContent = msg;
    t.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;background:#111;color:#fff;font:14px/1.4 system-ui;padding:10px 16px;border-radius:999px;box-shadow:0 4px 20px #0006;max-width:90vw;text-align:center";
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  };
  self.__pulsePreviewToast = toast;

  // Router fetches (RSC) come from the captured .rsc.txt files; anything else that would reach the server is refused.
  const realFetch = self.fetch.bind(self);
  self.fetch = async (input, init) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input), location.href);
    if (url.origin !== location.origin || url.href.startsWith(base)) return realFetch(input, init);
    const h = new Headers(init?.headers || req?.headers || {});
    const method = (init?.method || req?.method || "GET").toUpperCase();
    if (h.get("rsc") === "1" && method === "GET") {
      const r = route(url.href);
      if (h.get("next-router-prefetch") || !r.file) {
        if (!r.file && !h.get("next-router-prefetch")) toast("Not in this preview: " + r.key);
        return new Response("", { status: 404 });
      }
      // The screen's router data is the flight data inlined in its captured HTML.
      const html = await (await realFetch(base + r.file)).text();
      let body = "";
      for (const m of html.matchAll(/self\.__next_f\.push\((\[1,"[\s\S]*?"\])\)<\/script>/g)) body += JSON.parse(m[1])[1];
      const res = new Response(body, { status: 200, headers: { "content-type": "text/x-component" } });
      Object.defineProperty(res, "url", { value: url.href });
      return res;
    }
    if (method !== "GET") {
      toast("Preview only: changes aren't saved");
      return new Response("", { status: 503 });
    }
    return realFetch(input, init);
  };

  // Hard navigations (a reload, a plain link Next didn't handle) land on the captured file.
  addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]");
    if (!a || a.target === "_blank" || e.defaultPrevented) return;
    const url = new URL(a.getAttribute("href"), location.href);
    if (url.origin !== location.origin) return;
    const r = route(url.href);
    if (!r.file) { e.preventDefault(); e.stopImmediatePropagation(); toast("Not in this preview: " + r.key); }
  }, true);

  // Forms post to the server: nothing to post to here.
  addEventListener("submit", (e) => {
    if (e.target.closest?.("form[action^='http']")) { e.preventDefault(); toast("Preview only: changes aren't saved"); }
  }, true);

  // Service workers are blocked in artifacts: a stub that never installs, so the app's PWA code stays quiet.
  const never = new Promise(() => {});
  const reg = { waiting: null, installing: null, active: null, addEventListener() {}, removeEventListener() {}, update: () => Promise.resolve(), unregister: () => Promise.resolve(true) };
  const sw = { controller: null, ready: never, register: () => Promise.resolve(reg), getRegistration: () => Promise.resolve(undefined),
    getRegistrations: () => Promise.resolve([]), addEventListener() {}, removeEventListener() {} };
  try { Object.defineProperty(navigator, "serviceWorker", { value: sw, configurable: true }); } catch {}
})();
