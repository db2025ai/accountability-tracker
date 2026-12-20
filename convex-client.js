/* ========================================
   Life OS - Convex Sync Layer
   Uses Convex HTTP API directly — no WebSocket/SDK needed.
   Falls back silently to LocalStorage if not configured.
   ======================================== */

class ConvexDataLayer {
    constructor(convexUrl, appKey) {
        this.convexUrl = convexUrl ? convexUrl.replace(/\/$/, '') : null;
        this.connected = !!convexUrl;
        // Every app function on the server checks this key (Convex env var APP_KEY). Without
        // the right one nothing loads or saves, and `unauthorized` says why.
        this.appKey = appKey || '';
        this.unauthorized = false;
        // Saves go out one at a time, newest snapshot last. Each tick used to fire its own
        // ~0.5 MB upload; on a phone they could land out of order, leaving an older copy on the
        // server, and the next poll then pulled that older copy back over the newer local data
        // (ticks vanishing 10-30 seconds after he made them).
        this._inFlight = null;
        this._queued = null;
        this._lastLocalChange = 0;
        this._ownUpdatedAt = null;
    }

    // True while a local change hasn't reached the server yet, or did only a moment ago
    hasPendingSave(graceMs = 5000) {
        return !!(this._inFlight || this._queued) || Date.now() - this._lastLocalChange < graceMs;
    }

    changedLocallySince(t) {
        return this._lastLocalChange >= t;
    }

    isConnected() {
        return !!this.convexUrl;
    }

    async _init() {
        // Nothing to init — HTTP API needs no handshake
        return true;
    }

    unsubscribe() {
        clearInterval(this._pollInterval);
    }

    // One function call over the HTTP API, with the app key. Notes an "Unauthorized" reply.
    async call(kind, path, args = {}) {
        const resp = await fetch(`${this.convexUrl}/api/${kind}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path, args: this.appKey ? { ...args, appKey: this.appKey } : args, format: 'json' })
        });
        const result = await resp.json().catch(() => null);
        const ok = resp.ok && result?.status === 'success';
        const error = ok ? '' : String(result?.errorData ?? result?.errorMessage ?? `HTTP ${resp.status}`);
        if (ok) this.unauthorized = false;
        else if (/Unauthorized/.test(error)) this.unauthorized = true;
        return { ok, error, value: ok ? result.value : undefined };
    }

    // Load data from Convex via HTTP query API
    async load() {
        if (!this.convexUrl) return null;
        try {
            const r = await this.call('query', 'functions:getData');
            if (!r.ok) {
                console.error('[LifeOS] Convex load failed:', r.error);
                return null;
            }
            const data = r.value;
            if (!data) return null;
            return typeof data === 'string' ? JSON.parse(data) : data;
        } catch (e) {
            console.error('[LifeOS] Convex load error:', e);
            return null;
        }
    }

    // Save data to Convex via HTTP mutation API. Snapshots now; one request at a time, and only
    // the newest waiting snapshot is sent next, so the server always ends on the latest data.
    save(payload) {
        if (!this.convexUrl) return Promise.resolve();
        this._lastLocalChange = Date.now();
        this._queued = JSON.stringify(payload);
        if (this._inFlight) return this._inFlight;
        this._inFlight = (async () => {
            try {
                while (this._queued) {
                    const body = this._queued;
                    this._queued = null;
                    try {
                        const r = await this.call('mutation', 'functions:setData', { payload: body });
                        if (!r.ok) console.error('[LifeOS] Convex save failed:', r.error);
                    } catch (e) {
                        console.error('[LifeOS] Convex save error:', e);
                    }
                }
                // Remember the server's stamp for our own write, so the poll doesn't reload it
                try {
                    const r = await this.call('query', 'functions:getUpdatedAt');
                    if (r.ok) this._ownUpdatedAt = r.value;
                } catch (e) { /* the poll just reloads once */ }
            } finally {
                this._inFlight = null;
            }
        })();
        return this._inFlight;
    }

    // Call any Convex function over HTTP; throws on failure (unlike load/save)
    async run(kind, path, args = {}) {
        if (!this.convexUrl) throw new Error('Convex is not connected');
        const r = await this.call(kind, path, args);
        if (!r.ok) throw new Error(r.error || `Convex ${kind} ${path} failed`);
        return r.value;
    }

    query(path, args) { return this.run('query', path, args); }
    mutation(path, args) { return this.run('mutation', path, args); }
    action(path, args) { return this.run('action', path, args); }

    // Polling-based subscribe — checks for changes every 30s. Never pulls while a local change is
    // still on its way up, and skips the stamp left by our own save.
    subscribe(callback) {
        if (!this.convexUrl) return;
        let lastUpdatedAt = null;
        this._pollInterval = setInterval(async () => {
            if (this.hasPendingSave()) return;
            try {
                const r = await this.call('query', 'functions:getUpdatedAt');
                if (!r.ok) return;
                const updatedAt = r.value;
                if (updatedAt && updatedAt !== lastUpdatedAt) {
                    if (lastUpdatedAt !== null && updatedAt !== this._ownUpdatedAt) {
                        // Something changed elsewhere — load full data
                        const started = Date.now();
                        const data = await this.load();
                        if (!data || this.changedLocallySince(started) || this.hasPendingSave()) return; // try again next poll
                        callback(data);
                    }
                    lastUpdatedAt = updatedAt;
                }
            } catch (e) { /* silent */ }
        }, 30000);
    }
}

window.ConvexDataLayer = ConvexDataLayer;
