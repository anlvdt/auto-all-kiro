const WebSocket = require('ws');
const http = require('http');
const fs = require('fs');
const path = require('path');

class CDPHandler {
    constructor(startPort = 9000, endPort = 9030, logger = console.log) {
        this.startPort = startPort;
        this.endPort = endPort;
        this.logger = logger;
        this.connections = new Map();
        this.messageId = 1;
        this.pendingMessages = new Map();
        this.isEnabled = false;
        this.cachedScript = null;
        this.cachedTrustEngine = null;
        this.commandTimeout = 3000;
        // Scan cache: avoid 31 HTTP requests every 5s
        this._lastScanResult = [];
        this._lastScanTime = 0;
        this._scanCacheMs = 30000; // re-scan ports every 30s
    }

    log(...args) {
        if (this.logger) this.logger(`[CDP] ${args.join(' ')}`);
    }

    async scanForInstances() {
        const now = Date.now();
        if ((now - this._lastScanTime) < this._scanCacheMs) {
            return this._lastScanResult;
        }
        const scanPromises = [];
        for (let port = this.startPort; port <= this.endPort; port++) {
            scanPromises.push(
                this.getPages(port)
                    .then(pages => (pages.length > 0 ? { port, pages } : null))
                    .catch(() => null)
            );
        }
        const results = await Promise.all(scanPromises);
        this._lastScanResult = results.filter(res => res !== null);
        this._lastScanTime = now;
        return this._lastScanResult;
    }

    /** Force a fresh port scan on next call */
    invalidateScanCache() {
        this._lastScanTime = 0;
    }

    /** Invalidate cached scripts so they are re-read from disk */
    invalidateScriptCache() {
        this.cachedScript = null;
        this.cachedTrustEngine = null;
    }

    getPages(port) {
        return new Promise((resolve, reject) => {
            const req = http.get({ hostname: '127.0.0.1', port, path: '/json/list', timeout: 500 }, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try { resolve(JSON.parse(data).filter(p => p.webSocketDebuggerUrl)); }
                    catch (e) { reject(e); }
                });
            });
            req.on('error', reject);
            req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
        });
    }

    async start(config) {
        this.isEnabled = true;
        const instances = await this.scanForInstances();

        for (const instance of instances) {
            for (const page of instance.pages) {
                if (!this.connections.has(page.id)) {
                    await this.connectToPage(page);
                }
                if (this.connections.has(page.id)) {
                    await this.injectAndStart(page.id, config);
                }
            }
        }
    }

    async stop() {
        this.isEnabled = false;

        const stopPromises = [];
        for (const [pageId] of this.connections) {
            stopPromises.push(
                this.sendCommand(pageId, 'Runtime.evaluate', {
                    expression: 'if(typeof window !== "undefined" && window.__kiroAutoStop) window.__kiroAutoStop()'
                }).catch(() => { })
            );
        }

        await Promise.allSettled(stopPromises);
        this.disconnectAll();
    }

    async connectToPage(page) {
        return new Promise((resolve) => {
            const ws = new WebSocket(page.webSocketDebuggerUrl);
            const connectTimeout = setTimeout(() => {
                try { ws.close(); } catch (e) { }
                this.connections.delete(page.id);
                resolve(false);
            }, 5000);
            ws.on('open', () => {
                clearTimeout(connectTimeout);
                this.connections.set(page.id, { ws, injected: false });
                resolve(true);
            });
            ws.on('message', (data) => {
                try {
                    const msg = JSON.parse(data.toString());
                    if (msg.id && this.pendingMessages.has(msg.id)) {
                        const { resolve: res, reject: rej } = this.pendingMessages.get(msg.id);
                        this.pendingMessages.delete(msg.id);
                        msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
                    }
                } catch (e) { }
            });
            ws.on('error', () => {
                clearTimeout(connectTimeout);
                this.connections.delete(page.id);
                resolve(false);
            });
            ws.on('close', () => {
                clearTimeout(connectTimeout);
                // Reject all pending messages for this connection
                for (const [msgId, pending] of this.pendingMessages) {
                    if (pending.pageId === page.id) {
                        this.pendingMessages.delete(msgId);
                        pending.reject(new Error('connection closed'));
                    }
                }
                this.connections.delete(page.id);
            });
        });
    }

    async injectAndStart(pageId, config) {
        const conn = this.connections.get(pageId);
        if (!conn) return;

        try {
            if (!conn.injected) {
                // Inject trust engine as window global (single source of truth)
                if (!this.cachedTrustEngine) {
                    const tePath = path.join(__dirname, 'trust-engine.js');
                    const teSource = fs.readFileSync(tePath, 'utf8');
                    // Wrap CommonJS module to expose as window.__kiroTrustEngine
                    this.cachedTrustEngine = `(function(){
                        if(window.__kiroTrustEngine) return;
                        var module = { exports: {} };
                        var exports = module.exports;
                        ${teSource}
                        window.__kiroTrustEngine = module.exports;
                    })();`;
                }
                await this.sendCommand(pageId, 'Runtime.evaluate', {
                    expression: this.cachedTrustEngine,
                    userGesture: true
                });

                if (!this.cachedScript) {
                    const scriptPath = path.join(__dirname, 'full_cdp_script.js');
                    this.cachedScript = fs.readFileSync(scriptPath, 'utf8');
                }
                const result = await this.sendCommand(pageId, 'Runtime.evaluate', {
                    expression: this.cachedScript,
                    userGesture: true,
                    awaitPromise: true
                });

                if (!result.exceptionDetails) {
                    conn.injected = true;
                    this.log(`Injected core onto ${pageId}`);
                }
            }

            if (conn.injected) {
                await this.sendCommand(pageId, 'Runtime.evaluate', {
                    expression: `(function(){
                        const g = (typeof window !== 'undefined') ? window : (typeof globalThis !== 'undefined' ? globalThis : self);
                        if(g && typeof g.__kiroAutoStart === 'function'){
                            g.__kiroAutoStart(${JSON.stringify(config)});
                            return "started";
                        }
                        return "not_found";
                    })()`
                });
            }
        } catch (e) {
            this.log(`Failed to start/update on ${pageId}: ${e.message}`);
        }
    }

    sendCommand(pageId, method, params = {}) {
        const conn = this.connections.get(pageId);
        if (!conn || conn.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('connection dead'));
        const id = this.messageId++;
        if (this.messageId > 2147483647) this.messageId = 1;
        return new Promise((resolve, reject) => {
            this.pendingMessages.set(id, { resolve, reject, pageId });
            conn.ws.send(JSON.stringify({ id, method, params }));
            setTimeout(() => {
                if (this.pendingMessages.has(id)) {
                    this.pendingMessages.delete(id);
                    reject(new Error('timeout'));
                }
            }, this.commandTimeout);
        });
    }

    async getStats() {
        if (!this.isEnabled) return { clicks: 0, timeSavedMs: 0 };
        const stats = { clicks: 0, timeSavedMs: 0 };
        const statPromises = [];

        for (const [pageId] of this.connections) {
            statPromises.push(
                this.sendCommand(pageId, 'Runtime.evaluate', {
                    expression: 'if(typeof window !== "undefined" && window.__kiroAutoStats) JSON.stringify(window.__kiroAutoStats); else null;'
                }).then(res => {
                    const val = res.result?.value;
                    if (val && val !== 'null') {
                        const s = JSON.parse(val);
                        stats.clicks += s.clicks || 0;
                        stats.timeSavedMs += s.timeSavedMs || 0;
                    }
                }).catch(() => { })
            );
        }
        await Promise.all(statPromises);
        return stats;
    }

    disconnectAll() {
        for (const [, conn] of this.connections) try { conn.ws.close(); } catch (e) { }
        this.connections.clear();
    }
}

module.exports = { CDPHandler };
