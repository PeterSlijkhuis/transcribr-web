/*! coi-serviceworker v0.1.7 - Guido Zuidhof and contributors, licensed under MIT */
let coepCredentialless = false;
if (typeof window === 'undefined') {
    self.addEventListener("install", () => self.skipWaiting());
    self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

    self.addEventListener("message", (ev) => {
        if (!ev.data) {
            return;
        } else if (ev.data.type === "deregister") {
            self.registration
                .unregister()
                .then(() => {
                    return self.clients.matchAll();
                })
                .then(clients => {
                    clients.forEach((client) => client.navigate(client.url));
                });
        } else if (ev.data.type === "coepCredentialless") {
            coepCredentialless = ev.data.value;
        }
    });

    self.addEventListener("fetch", function (event) {
        const r = event.request;
        if (r.cache === "only-if-cached" && r.mode !== "same-origin") {
            return;
        }

        const request = (coepCredentialless && r.mode === "no-cors")
            ? new Request(r, {
                credentials: "omit",
            })
            : r;
        // transcribr-web: keep a copy of the app's own files and the GPU
        // engine's pinned jsDelivr scripts (network first, cache when offline)
        // so the installed app works without a network. The CPU engines and
        // all models are cached by engines/fetch-cached.js and Transformers.js.
        const own = r.method === "GET" &&
            (r.url.startsWith(self.registration.scope) || r.url.startsWith("https://cdn.jsdelivr.net/npm/"));
        event.respondWith(
            (own ? fetchAndKeep(request) : fetch(request))
                .then((response) => {
                    if (response.status === 0) {
                        return response;
                    }

                    const newHeaders = new Headers(response.headers);
                    newHeaders.set("Cross-Origin-Embedder-Policy",
                        coepCredentialless ? "credentialless" : "require-corp"
                    );
                    if (!coepCredentialless) {
                        newHeaders.set("Cross-Origin-Resource-Policy", "cross-origin");
                    }
                    newHeaders.set("Cross-Origin-Opener-Policy", "same-origin");

                    return new Response(response.body, {
                        status: response.status,
                        statusText: response.statusText,
                        headers: newHeaders,
                    });
                })
                .catch((e) => console.error(e))
        );
    });

    const SHELL_CACHE = "transcribr-web-shell";
    async function fetchAndKeep(request) {
        let response;
        try {
            response = await fetch(request);
        } catch (e) {
            // Offline: fall back to the saved copy, else report the network error.
            const cached = await caches.match(request, { cacheName: SHELL_CACHE, ignoreSearch: true }).catch(() => undefined);
            if (cached) return cached;
            throw e;
        }
        // A failed save only costs the offline copy, never this response.
        if (response.status === 200) {
            const copy = response.clone();
            caches.open(SHELL_CACHE)
                .then((cache) => cache.put(request, copy))
                .catch((e) => console.warn("Offline copy not saved:", request.url, e));
        }
        return response;
    }

} else {
    (() => {
        // You can customize the behavior of this script through a global `coi` variable.
        const coi = {
            shouldRegister: () => true,
            shouldDeregister: () => false,
            // transcribr-web: always require-corp. Upstream's default picks
            // "credentialless" for Safari, which doesn't support it, so Safari
            // never became cross-origin isolated. Every cross-origin load here
            // is CORS, which require-corp allows.
            coepCredentialless: () => false,
            doReload: () => window.location.reload(),
            quiet: false,
            ...window.coi
        };

        const n = navigator;

        if (n.serviceWorker && n.serviceWorker.controller) {
            n.serviceWorker.controller.postMessage({
                type: "coepCredentialless",
                value: coi.coepCredentialless(),
            });

            if (coi.shouldDeregister()) {
                n.serviceWorker.controller.postMessage({ type: "deregister" });
            }
        }

        // transcribr-web: register even when already isolated (headers from the
        // server, or this worker), since it also makes the app installable and
        // offline. Only reload when the page still needs isolating.
        if (!coi.shouldRegister()) return;
        const needsReload = window.crossOriginIsolated === false;

        if (!window.isSecureContext) {
            !coi.quiet && console.log("COOP/COEP Service Worker not registered, a secure context is required.");
            return;
        }

        // In some environments (e.g. Chrome incognito mode) this won't be available
        if (n.serviceWorker) {
            n.serviceWorker.register(window.document.currentScript.src).then(
                (registration) => {
                    !coi.quiet && console.log("COOP/COEP Service Worker registered", registration.scope);

                    registration.addEventListener("updatefound", () => {
                        if (!needsReload) return;
                        !coi.quiet && console.log("Reloading page to make use of updated COOP/COEP Service Worker.");
                        coi.doReload();
                    });

                    // If the registration is active, but it's not controlling the page
                    if (needsReload && registration.active && !n.serviceWorker.controller) {
                        !coi.quiet && console.log("Reloading page to make use of COOP/COEP Service Worker.");
                        coi.doReload();
                    }
                },
                (err) => {
                    !coi.quiet && console.error("COOP/COEP Service Worker failed to register:", err);
                }
            );
        }
    })();
}
