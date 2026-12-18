// A service worker that adds the headers that make a page cross-origin isolated
// (GitHub Pages can't send them), so the page's workers can share memory and one can
// wait on another (db.js). On Pages it sits at the site's root (see
// .github/workflows/pages.yml), as its workers' scripts, under v/<commit>/, must be in
// its scope to get the headers too. Of pages, only the SQL one: the others load as
// they would without it. Only this site's own files: the others (jsDelivr, the index)
// already allow being read from here.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.cache === "only-if-cached") return;
  if (e.request.mode === "navigate" && !url.pathname.includes("/sql/")) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.status === 0) return res;
    const headers = new Headers(res.headers);
    headers.set("Cross-Origin-Embedder-Policy", "require-corp");
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    headers.set("Cross-Origin-Resource-Policy", "same-origin");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }));
});
