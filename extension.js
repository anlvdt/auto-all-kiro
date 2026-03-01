const vscode = require('vscode');
const path = require('path');
const { DEFAULT_BANNED_COMMANDS, flattenBannedCommands } = require('./main_scripts/trust-engine');

const GLOBAL_STATE_KEY = 'auto-all-kiro-enabled';
const BACKGROUND_MODE_KEY = 'auto-all-kiro-bg';
const BANNED_COMMANDS_KEY = 'auto-all-kiro-banned';
const TRUSTED_COMMANDS_KEY = 'auto-all-kiro-trusted';
const SPEC_AUTO_ACCEPT_KEY = 'auto-all-kiro-spec';
const SPEC_DEFAULT_RESPONSE_KEY = 'auto-all-kiro-spec-response';

let isEnabled = false;
let backgroundModeEnabled = false;
let specAutoAcceptEnabled = false;
let specDefaultResponse = 'Looks good, proceed';

let pollFrequency = 100;
let bannedCommands = flattenBannedCommands(DEFAULT_BANNED_COMMANDS);
let trustedCommands = ["npm *", "yarn *", "pnpm *", "git *", "tsc *", "pytest *"];

let pollTimer;
let statusBarItem;
let outputChannel;
let globalContext;
let isPolling = false; // Guard against concurrent poll ticks

let cdpHandler;

function log(message) {
    try {
        const timestamp = new Date().toISOString().split('T')[1].split('.')[0];
        const logLine = `[${timestamp}] ${message}`;
        outputChannel.appendLine(logLine);
        console.log(logLine);
    } catch (e) {
        console.error('Logging failed:', e);
    }
}

let dashboardProvider;

class DashboardViewProvider {
    constructor(extensionUri) {
        this._extensionUri = extensionUri;
    }

    resolveWebviewView(webviewView) {
        this._view = webviewView;
        webviewView.webview.options = { enableScripts: true };
        webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);

        webviewView.webview.onDidReceiveMessage(data => {
            switch (data.command) {
                case 'toggle':
                    vscode.commands.executeCommand('auto-all-kiro.cycleState');
                    break;
                case 'toggleSpec':
                    vscode.commands.executeCommand('auto-all-kiro.toggleSpec');
                    break;
                case 'requestSettings':
                    this.updateSettings();
                    break;
                case 'requestStats':
                    this.refreshAnalytics();
                    break;
                case 'addSetting':
                    this.addSetting(data.type, data.value);
                    break;
                case 'removeSetting':
                    this.removeSetting(data.type, data.value);
                    break;
                case 'resetSettings':
                    this.resetSettings();
                    break;
                case 'saveSpecResponse':
                    this.saveSpecResponse(data.value);
                    break;
            }
        });

        this.updateStats();
    }

    updateStats(stats = { clicks: 0, timeSavedMs: 0 }) {
        if (!this._view) return;
        let mode = 'OFF';
        if (isEnabled && !backgroundModeEnabled) mode = 'SINGLE-TAB';
        else if (isEnabled && backgroundModeEnabled && !specAutoAcceptEnabled) mode = 'MULTI-TAB';
        else if (isEnabled && specAutoAcceptEnabled) mode = 'SPEC';
        this._view.webview.postMessage({
            type: 'updateStats',
            clicks: stats.clicks,
            timeSaved: (stats.timeSavedMs / 1000).toFixed(0),
            mode: mode
        });
    }

    updateSettings() {
        if (!this._view) return;
        this._view.webview.postMessage({
            type: 'updateSettings',
            trusted: trustedCommands,
            banned: bannedCommands,
            specDefaultResponse: specDefaultResponse
        });
    }

    async refreshAnalytics() {
        if (!cdpHandler || !isEnabled) {
            this.updateStats();
            return;
        }
        try {
            const stats = await cdpHandler.getStats();
            this.updateStats(stats);
            const instances = await cdpHandler.scanForInstances();
            this.updateSessions(instances);
        } catch (e) {
            this.updateStats();
        }
    }

    async saveSpecResponse(value) {
        specDefaultResponse = value;
        await globalContext.globalState.update(SPEC_DEFAULT_RESPONSE_KEY, specDefaultResponse);
        syncSessions();
    }

    async addSetting(type, value) {
        if (type === 'trusted') {
            if (!trustedCommands.includes(value)) {
                trustedCommands.push(value);
                await globalContext.globalState.update(TRUSTED_COMMANDS_KEY, trustedCommands);
            }
        } else {
            if (!bannedCommands.includes(value)) {
                bannedCommands.push(value);
                await globalContext.globalState.update(BANNED_COMMANDS_KEY, bannedCommands);
            }
        }
        this.updateSettings();
        syncSessions();
    }

    async removeSetting(type, value) {
        if (type === 'trusted') {
            trustedCommands = trustedCommands.filter(c => c !== value);
            await globalContext.globalState.update(TRUSTED_COMMANDS_KEY, trustedCommands);
        } else {
            bannedCommands = bannedCommands.filter(c => c !== value);
            await globalContext.globalState.update(BANNED_COMMANDS_KEY, bannedCommands);
        }
        this.updateSettings();
        syncSessions();
    }

    async resetSettings() {
        trustedCommands = ["npm *", "yarn *", "pnpm *", "git *", "tsc *", "pytest *"];
        bannedCommands = flattenBannedCommands(DEFAULT_BANNED_COMMANDS);
        specDefaultResponse = 'Looks good, proceed';
        await globalContext.globalState.update(TRUSTED_COMMANDS_KEY, trustedCommands);
        await globalContext.globalState.update(BANNED_COMMANDS_KEY, bannedCommands);
        await globalContext.globalState.update(SPEC_DEFAULT_RESPONSE_KEY, specDefaultResponse);
        this.updateSettings();
        syncSessions();
    }

    updateSessions(sessions) {
        if (!this._view) return;
        const data = sessions.length === 0
            ? []
            : sessions.map(s => ({
                port: Number(s.port) || 0,
                pages: Number(s.pages?.length) || 0
            }));
        this._view.webview.postMessage({ type: 'updateSessions', sessions: data });
    }

    _getHtmlForWebview(webview) {
        const fs = require('fs');
        const scriptPath = path.join(this._extensionUri.fsPath, 'main_scripts', 'dashboard.html');
        let html = fs.readFileSync(scriptPath, 'utf8');

        // Ensure the path is absolute and correctly handled by VS Code webview
        const iconDiskPath = vscode.Uri.file(path.join(this._extensionUri.fsPath, 'extension_icon.png'));
        const iconPath = webview.asWebviewUri(iconDiskPath);

        return html.replace(/\${iconPath}/g, iconPath.toString())
            .replace(/\${version}/g, require('./package.json').version);
    }
}

async function activate(context) {
    globalContext = context;
    console.log('auto-all-kiro: Activator called.');

    try {
        dashboardProvider = new DashboardViewProvider(context.extensionUri);
        context.subscriptions.push(
            vscode.window.registerWebviewViewProvider('kiro-auto-dashboard', dashboardProvider)
        );

        statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
        statusBarItem.command = 'auto-all-kiro.cycleState';
        statusBarItem.text = '$(sync~spin)';
        statusBarItem.tooltip = 'Kiro Auto-Accept: Loading...';
        context.subscriptions.push(statusBarItem);
        statusBarItem.show();

        isEnabled = context.globalState.get(GLOBAL_STATE_KEY, false);
        backgroundModeEnabled = context.globalState.get(BACKGROUND_MODE_KEY, false);
        specAutoAcceptEnabled = context.globalState.get(SPEC_AUTO_ACCEPT_KEY, false);
        specDefaultResponse = context.globalState.get(SPEC_DEFAULT_RESPONSE_KEY, 'Looks good, proceed');

        // Load custom commands if user overridden
        bannedCommands = context.globalState.get(BANNED_COMMANDS_KEY, bannedCommands);
        trustedCommands = context.globalState.get(TRUSTED_COMMANDS_KEY, trustedCommands);

        pollFrequency = vscode.workspace.getConfiguration('auto-all-kiro').get('pollFrequency') || 100;

        outputChannel = vscode.window.createOutputChannel('Kiro Auto-Accept');
        context.subscriptions.push(outputChannel);

        log(`Kiro Auto-Accept: Activating...`);

        try {
            const { CDPHandler } = require('./main_scripts/cdp-handler');
            cdpHandler = new CDPHandler(9000, 9030, log);
            cdpHandler.invalidateScriptCache();
            log(`CDP handler initialized for Kiro.`);
        } catch (err) {
            log(`Failed to initialize CDP handler: ${err.message}`);
            vscode.window.showErrorMessage(`Kiro Auto-Accept Error: ${err.message}`);
        }

        updateStatusBar();

        context.subscriptions.push(
            vscode.commands.registerCommand('auto-all-kiro.toggle', () => handleToggle(context)),
            vscode.commands.registerCommand('auto-all-kiro.cycleState', () => handleCycleState(context)),
            vscode.commands.registerCommand('auto-all-kiro.toggleSpec', () => handleToggleSpec(context))
        );

        if (isEnabled) {
            startPolling();
        }

        log('Kiro Auto-Accept: Activation complete');
    } catch (error) {
        console.error('ACTIVATION CRITICAL FAILURE:', error);
        vscode.window.showErrorMessage(`Kiro Auto-Accept failed to activate: ${error.message}`);
    }
}

async function handleToggle(context) {
    isEnabled = !isEnabled;
    await context.globalState.update(GLOBAL_STATE_KEY, isEnabled);
    updateStatusBar();

    if (isEnabled) {
        startPolling();
    } else {
        stopPolling();
    }
}

async function handleCycleState(context) {
    if (!isEnabled) {
        // OFF → SINGLE
        isEnabled = true;
        backgroundModeEnabled = false;
        specAutoAcceptEnabled = false;
        await context.globalState.update(GLOBAL_STATE_KEY, true);
        await context.globalState.update(BACKGROUND_MODE_KEY, false);
        await context.globalState.update(SPEC_AUTO_ACCEPT_KEY, false);
        startPolling();
    } else if (!backgroundModeEnabled && !specAutoAcceptEnabled) {
        // SINGLE → MULTI
        backgroundModeEnabled = true;
        await context.globalState.update(BACKGROUND_MODE_KEY, true);
        syncSessions();
    } else if (backgroundModeEnabled && !specAutoAcceptEnabled) {
        // MULTI → SPEC
        specAutoAcceptEnabled = true;
        await context.globalState.update(SPEC_AUTO_ACCEPT_KEY, true);
        syncSessions();
    } else {
        // SPEC → OFF
        isEnabled = false;
        backgroundModeEnabled = false;
        specAutoAcceptEnabled = false;
        await context.globalState.update(GLOBAL_STATE_KEY, false);
        await context.globalState.update(BACKGROUND_MODE_KEY, false);
        await context.globalState.update(SPEC_AUTO_ACCEPT_KEY, false);
        stopPolling();
    }
    updateStatusBar();
    if (dashboardProvider) dashboardProvider.updateStats();

    // Proactively open sidebar dashboard for visibility
    vscode.commands.executeCommand('workbench.view.extension.kiro-auto-explorer');

    // Brief notification so user knows what mode they switched to
    const modeName = !isEnabled ? 'OFF' : (backgroundModeEnabled ? (specAutoAcceptEnabled ? 'SPEC' : 'MULTI-TAB') : 'SINGLE-TAB');
    vscode.window.setStatusBarMessage(`Kiro Auto-Accept: ${modeName}`, 2000);
}

async function handleToggleSpec(context) {
    specAutoAcceptEnabled = !specAutoAcceptEnabled;
    await context.globalState.update(SPEC_AUTO_ACCEPT_KEY, specAutoAcceptEnabled);

    // Auto-enable extension if turning spec on while extension is off
    if (specAutoAcceptEnabled && !isEnabled) {
        isEnabled = true;
        backgroundModeEnabled = true;
        await context.globalState.update(GLOBAL_STATE_KEY, true);
        await context.globalState.update(BACKGROUND_MODE_KEY, true);
        startPolling();
    }

    updateStatusBar();
    syncSessions();
    if (dashboardProvider) dashboardProvider.updateStats();
}

async function syncSessions() {
    if (cdpHandler) {
        try {
            await cdpHandler.start({
                isBackgroundMode: backgroundModeEnabled,
                pollInterval: pollFrequency,
                bannedCommands: bannedCommands,
                trustedCommands: trustedCommands,
                specAutoAcceptEnabled: specAutoAcceptEnabled,
                specDefaultResponse: specDefaultResponse
            });
        } catch (err) {
            log(`CDP: Sync error: ${err.message}`);
        }
    }
}

async function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    log('Monitoring session...');

    // Initial sync
    try { await syncSessions(); } catch (e) { log(`Initial sync error: ${e.message}`); }

    pollTimer = setInterval(async () => {
        if (!isEnabled || isPolling) return;
        isPolling = true;
        try {
            await syncSessions();

            if (cdpHandler && dashboardProvider) {
                const stats = await cdpHandler.getStats();
                dashboardProvider.updateStats(stats);

                const instances = await cdpHandler.scanForInstances();
                dashboardProvider.updateSessions(instances);

                updateStatusBar(stats);
            }
        } finally {
            isPolling = false;
        }
    }, 15000);
}

async function stopPolling() {
    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
    if (cdpHandler) await cdpHandler.stop();
    log('Polling stopped');
    if (dashboardProvider) dashboardProvider.updateStats();
    updateStatusBar();
}

function updateStatusBar(stats = { clicks: 0, timeSavedMs: 0 }) {
    if (!statusBarItem) return;

    const saved = (stats.timeSavedMs / 1000).toFixed(0);

    if (!isEnabled) {
        statusBarItem.text = '$(circle-slash) Kiro OFF';
        statusBarItem.color = undefined;
        const tip = new vscode.MarkdownString('Kiro Auto-Accept is **DISABLED**\n\nClick to Enable');
        tip.isTrusted = true;
        statusBarItem.tooltip = tip;
    } else if (!backgroundModeEnabled) {
        statusBarItem.text = '$(shield) Kiro ON';
        statusBarItem.color = new vscode.ThemeColor('statusBarItem.prominentForeground');
        const tip = new vscode.MarkdownString(`**Kiro Auto-Accept: SINGLE TAB**\n\n▶ Clicks: ${stats.clicks} | ⏱ Saved: ${saved}s\n\nClick to switch to Multi-Tab`);
        tip.isTrusted = true;
        statusBarItem.tooltip = tip;
    } else if (!specAutoAcceptEnabled) {
        statusBarItem.text = '$(layers-active) Kiro Multi';
        statusBarItem.color = new vscode.ThemeColor('testing.iconPassed');
        const tip = new vscode.MarkdownString(`**Kiro Auto-Accept: MULTI-TAB**\n\n▶ Clicks: ${stats.clicks} | ⏱ Saved: ${saved}s\n\nClick to enable Spec Auto-Accept`);
        tip.isTrusted = true;
        statusBarItem.tooltip = tip;
    } else {
        statusBarItem.text = '$(beaker) Kiro SPEC';
        statusBarItem.color = new vscode.ThemeColor('charts.purple');
        const tip = new vscode.MarkdownString(`**Kiro Auto-Accept: SPEC MODE**\n\n▶ Clicks: ${stats.clicks} | ⏱ Saved: ${saved}s\n\nSpec Workflow auto-accept active\n\nClick to disable`);
        tip.isTrusted = true;
        statusBarItem.tooltip = tip;
    }
}

function deactivate() {
    stopPolling();
}

module.exports = { activate, deactivate };
