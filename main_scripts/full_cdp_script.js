(function () {
    "use strict";

    if (typeof window === 'undefined') return;

    const log = (msg) => console.log(`[Kiro Auto] ${msg}`);

    let config = {
        pollInterval: 100,
        bannedCommands: [],
        trustedCommands: [],
        specAutoAcceptEnabled: false,
        specDefaultResponse: 'Looks good, proceed'
    };

    let timerId;
    let autoScrollObserver = null;
    let uiOverlay = null;

    // ROI Metrics — preserve across re-injection
    let stats = window.__kiroAutoStats || {
        clicks: 0,
        timeSavedMs: 0
    };
    window.__kiroAutoStats = stats;

    // Estimated time saved per action type (ms)
    const TIME_SAVED = { click: 1500, specOption: 5000, specApproval: 10000, specInput: 15000, specTask: 3000 };
    const AGENT_PANEL_SELECTORS = [
        '#kiro\\.agentPanel',
        '[class*="kiro"][class*="agent"]',
        '[class*="kiro"][class*="chat"]',
        '.interactive-session',
        '.chat-body',
        '[class*="agent"][class*="panel"]'
    ];

    const EXCLUDED_SELECTORS = [
        '#workbench\\.parts\\.editor',
        '.editor-widget',
        '.suggest-widget',
        '.editor-actions',
        '#workbench\\.parts\\.sidebar:not(:has(#kiro\\.agentPanel))',
        '#workbench\\.parts\\.activitybar',
        '#workbench\\.parts\\.statusbar',
        '.notifications-center',
        '.quick-input-widget'
    ];

    const BUTTON_SELECTORS = [
        'button',
        'a[role="button"]',
        '.monaco-button',
        '.kiro-button',
        '.accept-button',
        '[data-role="button"]',
        '[role="button"]'
    ];

    const ACTION_KEYWORDS = [
        'run', 'accept', 'apply', 'execute', 'continue',
        'proceed', 'approve', 'keep going',
        'chạy', 'chấp nhận', 'thực thi', 'tiếp tục'
    ];

    const REJECTION_KEYWORDS = [
        'reject', 'deny', 'cancel', 'skip', 'dismiss',
        'revert', 'undo', 'từ chối', 'hủy', 'bỏ qua'
    ];

    // Inject CSS for dynamic animations and effects
    const styleId = 'kiro-auto-styles';
    if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
            @keyframes kiroSlideUp {
                from { opacity: 0; transform: translateY(15px); }
                to { opacity: 1; transform: translateY(0); }
            }
            @keyframes kiroGlow {
                0% { box-shadow: 0 0 0 0 var(--vscode-testing-iconPassed, var(--vscode-textLink-foreground)); }
                70% { box-shadow: 0 0 0 6px transparent; }
                100% { box-shadow: 0 0 0 0 transparent; }
            }
            .kiro-state-active .kiro-dot {
                background-color: var(--vscode-testing-iconPassed, var(--vscode-textLink-foreground)) !important;
                animation: kiroGlow 1.5s infinite;
            }
            .kiro-state-idle .kiro-dot { background-color: var(--vscode-editorWarning-foreground, var(--vscode-textLink-foreground)) !important; }
            .kiro-state-sleep .kiro-dot { background-color: var(--vscode-disabledForeground) !important; }
            .kiro-state-sleep { opacity: 0.5; }
        `;
        document.head.appendChild(style);
    }

    const getDocuments = (root = document, visited = new WeakSet()) => {
        if (visited.has(root)) return [];
        visited.add(root);
        let docs = [root];
        try {
            const iframes = root.querySelectorAll('iframe, frame');
            for (const iframe of iframes) {
                try {
                    const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
                    if (iframeDoc) docs.push(...getDocuments(iframeDoc, visited));
                } catch (e) { }
            }
        } catch (e) { }
        return docs;
    };

    const queryAll = (selector) => {
        const results = [];
        getDocuments().forEach(doc => {
            try { results.push(...Array.from(doc.querySelectorAll(selector))); } catch (e) { }
        });
        return results;
    };

    // --- 1. NATIVE THEMED VISUAL OVERLAY ---
    let overlayContainer = null;

    function findAgentPanelContainer() {
        const selectors = ['#kiro\\.agentPanel', '.interactive-session', '.chat-body'];
        for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (el) return el;
        }
        return null;
    }

    function setupOverlay() {
        // Detect if overlay was detached from DOM (panel destroyed/recreated)
        if (uiOverlay && !uiOverlay.isConnected) {
            uiOverlay = null;
            _overlayCloseBtn = null;
            overlayContainer = null;
        }
        if (uiOverlay) return;

        overlayContainer = findAgentPanelContainer();
        if (!overlayContainer) return; // Can't position without a container

        // Ensure container is a positioning context
        const containerStyle = window.getComputedStyle(overlayContainer);
        if (containerStyle.position === 'static') {
            overlayContainer.style.position = 'relative';
        }

        uiOverlay = document.createElement('div');
        uiOverlay.id = 'kiro-auto-overlay';

        // Use native VS Code CSS variables to adapt flawlessly to ANY theme (Light, Dark, High Contrast)
        Object.assign(uiOverlay.style, {
            position: 'absolute',
            bottom: '25px',
            right: '25px',
            backgroundColor: 'var(--vscode-editorWidget-background)',
            color: 'var(--vscode-editorWidget-foreground)',
            padding: '10px 16px',
            borderRadius: '8px',
            fontFamily: 'var(--vscode-font-family, system-ui, sans-serif)',
            fontSize: '12px',
            fontWeight: '600',
            zIndex: '999999',
            boxShadow: 'var(--vscode-widget-shadow)',
            border: '1px solid var(--vscode-focusBorder)',
            pointerEvents: 'none',
            backdropFilter: 'blur(6px)',
            transition: 'all 0.3s ease',
            animation: 'kiroSlideUp 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
            cursor: 'default'
        });
        overlayContainer.appendChild(uiOverlay);

        // Hover: enable pointer events so close button works, disable when not hovering (#6)
        uiOverlay.addEventListener('mouseenter', () => { uiOverlay.style.pointerEvents = 'auto'; });
        uiOverlay.addEventListener('mouseleave', () => { uiOverlay.style.pointerEvents = 'none'; });

        updateOverlay('IDLE');
    }

    // Persistent close button ref to avoid re-creating listeners on every render
    let _overlayCloseBtn = null;

    function updateOverlay(status) {
        if (!uiOverlay) return;

        uiOverlay.className = `kiro-state-${status.toLowerCase()}`;
        const timeSavedSec = (stats.timeSavedMs / 1000).toFixed(1);

        // Build content without destroying close button — use a content container
        let contentDiv = uiOverlay.querySelector('.kiro-content');
        if (!contentDiv) {
            contentDiv = document.createElement('div');
            contentDiv.className = 'kiro-content';
            uiOverlay.appendChild(contentDiv);
        }
        contentDiv.innerHTML = `
            <div style="display: flex; align-items: center; gap: 8px;">
                <span class="kiro-dot" style="display: inline-block; width: 8px; height: 8px; border-radius: 50%;"></span>
                <span style="color: var(--vscode-textLink-foreground); font-weight: bold;">Kiro Enhancer: ${status}</span>
            </div>
            <div style="color: var(--vscode-descriptionForeground); font-size: 11px; font-weight: normal; margin-top: 2px;">
                ▶ Clicks: <span style="color: var(--vscode-editor-foreground); font-weight: 600;">${stats.clicks}</span> | 
                ⏱ Saved: <span style="color: var(--vscode-editor-foreground); font-weight: 600;">${timeSavedSec}s</span>
            </div>
        `;

        // Create close button once, wire events once
        if (!_overlayCloseBtn) {
            _overlayCloseBtn = document.createElement('button');
            _overlayCloseBtn.className = 'kiro-close-btn';
            _overlayCloseBtn.title = 'Hide overlay';
            _overlayCloseBtn.setAttribute('aria-label', 'Hide overlay');
            Object.assign(_overlayCloseBtn.style, {
                position: 'absolute', top: '2px', right: '4px', background: 'none',
                border: 'none', cursor: 'pointer', color: 'var(--vscode-descriptionForeground)',
                fontSize: '14px', lineHeight: '1', padding: '0 2px', opacity: '0', transition: 'opacity 0.2s'
            });
            _overlayCloseBtn.textContent = '×';
            _overlayCloseBtn.addEventListener('click', () => { if (uiOverlay) uiOverlay.style.display = 'none'; });
            uiOverlay.appendChild(_overlayCloseBtn);

            // Single pair of hover listeners for close button visibility (wired once)
            uiOverlay.addEventListener('mouseenter', () => { if (_overlayCloseBtn) _overlayCloseBtn.style.opacity = '1'; });
            uiOverlay.addEventListener('mouseleave', () => { if (_overlayCloseBtn) _overlayCloseBtn.style.opacity = '0'; });
        }
    }

    // --- 2. CHAT PANEL AUTO-SCROLL ---
    function setupAutoScroll() {
        if (autoScrollObserver) return;
        const targetSelectors = ['#kiro\\.agentPanel', '.chat-body', '.interactive-session'];
        let targetContainer = null;
        for (const selector of targetSelectors) {
            const found = document.querySelector(selector);
            if (found) {
                targetContainer = found;
                break;
            }
        }
        if (!targetContainer) return;

        const scrollableArea = targetContainer.querySelector('.monaco-scrollable-element') || targetContainer;
        autoScrollObserver = new MutationObserver((mutations) => {
            let shouldScroll = false;
            for (const mutation of mutations) {
                if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
                    shouldScroll = true;
                    break;
                }
            }
            if (shouldScroll) {
                // Only auto-scroll if user is near the bottom (within 150px)
                const distanceFromBottom = scrollableArea.scrollHeight - scrollableArea.scrollTop - scrollableArea.clientHeight;
                if (distanceFromBottom < 150) {
                    scrollableArea.scrollTop = scrollableArea.scrollHeight;
                }
            }
        });
        autoScrollObserver.observe(targetContainer, { childList: true, subtree: true });
        log('Auto-scroll MutationObserver attached.');
    }

    // --- 3. TRUST COMMANDS ENFORCEMENT (delegates to shared trust-engine module) ---
    const _te = window.__kiroTrustEngine || {};

    function isCommandDenied(commandText) {
        if (!commandText || config.bannedCommands.length === 0) return false;
        if (_te.isCommandDenied) return _te.isCommandDenied(commandText, config.bannedCommands);
        // Fallback if trust engine not injected (shouldn't happen)
        const lowerText = commandText.toLowerCase();
        return config.bannedCommands.some(p => lowerText.includes(p.trim().toLowerCase()));
    }

    function isCommandTrusted(commandText) {
        if (!commandText || config.trustedCommands.length === 0) return false;
        if (_te.isCommandTrusted) return _te.isCommandTrusted(commandText, config.trustedCommands);
        // Fallback
        const lowerCmd = commandText.toLowerCase();
        return config.trustedCommands.some(p => {
            const t = p.trim().toLowerCase();
            if (t === '*') return true;
            if (t.endsWith('*')) return lowerCmd.startsWith(t.slice(0, -1).toLowerCase());
            return lowerCmd.includes(t);
        });
    }

    // --- 4. TARGET SCOPING & SMART EXTRACTION ---
    function isInConversationArea(el) {
        for (const selector of EXCLUDED_SELECTORS) {
            try { if (el.closest(selector)) return false; } catch (e) { }
        }
        for (const selector of AGENT_PANEL_SELECTORS) {
            try { if (el.closest(selector)) return true; } catch (e) { }
        }
        return false;
    }

    function extractCommandText(el) {
        let commandText = '';
        let container = el.parentElement;
        let depth = 0;
        while (container && depth < 8) {
            const siblings = Array.from(container.children);
            for (const sib of siblings) {
                if (sib === el) continue;
                const codes = sib.querySelectorAll('pre, code, .terminal, [class*="command"], .token.builtin, [data-code], [class*="markdown"] code');
                for (const code of codes) {
                    if (code.textContent) commandText += ' ' + code.textContent.trim();
                }
            }
            if (commandText.length > 15) break;
            container = container.parentElement;
            depth++;
        }
        return commandText.trim();
    }

    function isAcceptButton(el) {
        if (!isInConversationArea(el)) return false;

        const text = (el.textContent || '').trim().toLowerCase();
        const aria = (el.getAttribute('aria-label') || '').trim().toLowerCase();
        const title = (el.getAttribute('title') || '').trim().toLowerCase();

        const combined = `${text} ${aria} ${title}`.trim();
        if (combined.length === 0 || combined.length > 100) return false;

        if (REJECTION_KEYWORDS.some(r => combined.includes(r))) return false;

        const isActionMatch = ACTION_KEYWORDS.some(a => {
            // Multi-word keywords use substring match; single short words use word boundary
            if (a.includes(' ')) return combined.includes(a);
            const re = new RegExp('\\b' + a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
            return re.test(combined);
        });
        if (!isActionMatch) return false;

        // Terminal command validation for run-type actions
        const runKeywords = ['run', 'execute', 'chạy', 'thực thi', 'apply'];
        const isRunAction = runKeywords.some(k => combined.includes(k));
        if (isRunAction) {
            const cmdText = extractCommandText(el);
            if (cmdText) {
                if (isCommandDenied(cmdText)) return false;
                if (!isCommandTrusted(cmdText)) return false;
            }
        }

        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && rect.width > 0 && !el.disabled && style.visibility !== 'hidden';
    }

    // --- 5. SPEC WORKFLOW AUTO-ACCEPT ---
    const SPEC_OPTION_KEYWORDS = [
        'requirements-first', 'design-first',
        'keep optional tasks', 'make all tasks required',
        'faster mvp', 'comprehensive from start'
    ];

    const SPEC_APPROVAL_KEYWORDS = [
        'yes', 'approve', 'looks good', 'move on', 'proceed',
        'lgtm', 'confirmed', 'go ahead'
    ];

    const SPEC_TASK_KEYWORDS = [
        'start task', 'execute task', 'run task'
    ];

    /**
     * Checks if an element is visible, enabled, and has non-zero dimensions.
     */
    function isElementInteractable(el) {
        try {
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            if (el.disabled) return false;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return false;
            return true;
        } catch (e) {
            return false;
        }
    }

    /**
     * Attempts to handle spec workflow prompts in the Agent Panel.
     * Returns true if a spec action was taken (clicked or submitted), false otherwise.
     */
    function handleSpecWorkflow(containers) {
        if (!config.specAutoAcceptEnabled) return false;

        // Single-scan: collect all buttons once, then classify
        const allButtons = [];
        const allInputs = [];
        containers.forEach(container => {
            BUTTON_SELECTORS.forEach(s => {
                try {
                    const elements = container.querySelectorAll(s);
                    for (const el of elements) {
                        if (!isInConversationArea(el) || !isElementInteractable(el)) continue;
                        allButtons.push(el);
                    }
                } catch (e) { }
            });
            try {
                const fields = container.querySelectorAll('input[type="text"], textarea, .monaco-inputbox input');
                for (const field of fields) {
                    if (!isInConversationArea(field)) continue;
                    if (field.value && field.value.trim().length > 0) continue;
                    allInputs.push(field);
                }
            } catch (e) { }
        });

        // Classify buttons into categories
        const optionButtons = [];
        const approvalButtons = [];
        const taskButtons = [];

        for (const el of allButtons) {
            const text = (el.textContent || '').trim().toLowerCase();
            const aria = (el.getAttribute('aria-label') || '').trim().toLowerCase();
            const combined = `${text} ${aria}`.trim();
            if (combined.length === 0 || combined.length > 200) continue;

            if (SPEC_OPTION_KEYWORDS.some(k => text.includes(k))) {
                optionButtons.push(el);
            } else if (SPEC_APPROVAL_KEYWORDS.some(k => combined.includes(k))) {
                approvalButtons.push(el);
            } else if (SPEC_TASK_KEYWORDS.some(k => combined.includes(k))) {
                taskButtons.push(el);
            }
        }

        // Priority: options > approval > input > task
        if (optionButtons.length > 0) {
            let target = optionButtons.find(el =>
                el.hasAttribute('data-recommended') ||
                el.classList.contains('recommended') ||
                (el.textContent || '').toLowerCase().includes('recommended')
            ) || optionButtons[0];

            log(`[SPEC] Auto-clicking option: "${target.textContent.trim()}"`);
            target.dispatchEvent(new MouseEvent('click', { view: window, bubbles: true, cancelable: true }));
            stats.clicks++;
            stats.timeSavedMs += TIME_SAVED.specOption;
            return true;
        }

        if (approvalButtons.length > 0) {
            const target = approvalButtons[0];
            log(`[SPEC] Auto-clicking approval: "${target.textContent.trim()}"`);
            target.dispatchEvent(new MouseEvent('click', { view: window, bubbles: true, cancelable: true }));
            stats.clicks++;
            stats.timeSavedMs += TIME_SAVED.specApproval;
            return true;
        }

        if (allInputs.length > 0) {
            const field = allInputs[0];
            const response = config.specDefaultResponse || 'Looks good, proceed';
            log(`[SPEC] Auto-filling input with: "${response}"`);

            const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
                window.HTMLInputElement.prototype, 'value'
            )?.set || Object.getOwnPropertyDescriptor(
                window.HTMLTextAreaElement.prototype, 'value'
            )?.set;

            if (nativeInputValueSetter) {
                nativeInputValueSetter.call(field, response);
            } else {
                field.value = response;
            }
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
            // Also dispatch InputEvent for Monaco/modern frameworks that listen for it
            try { field.dispatchEvent(new InputEvent('input', { bubbles: true, data: response, inputType: 'insertText' })); } catch (e) { }

            let submitBtn = field.parentElement?.querySelector('button, [role="button"]');
            if (!submitBtn && field.parentElement?.parentElement) {
                submitBtn = field.parentElement.parentElement.querySelector('button, [role="button"]');
            }
            if (submitBtn) {
                setTimeout(() => {
                    submitBtn.dispatchEvent(new MouseEvent('click', { view: window, bubbles: true, cancelable: true }));
                }, 100);
            } else {
                field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
            }

            stats.clicks++;
            stats.timeSavedMs += TIME_SAVED.specInput;
            return true;
        }

        if (taskButtons.length > 0) {
            const target = taskButtons[0];
            log(`[SPEC] Auto-clicking task action: "${target.textContent.trim()}"`);
            target.dispatchEvent(new MouseEvent('click', { view: window, bubbles: true, cancelable: true }));
            stats.clicks++;
            stats.timeSavedMs += TIME_SAVED.specTask;
            return true;
        }

        return false;
    }

    // --- SMART EVENT LOOP (CPU OPTIMIZED) ---
    function clickLoop() {
        // CPU Optimization: Look for Kiro agent panel
        const isPanelOpen = document.querySelector('#kiro\\.agentPanel, .chat-body, .interactive-session');

        let currentInterval = config.pollInterval;

        if (!isPanelOpen) {
            currentInterval = 2000; // Sleep mode if Kiro chat isn't open
            updateOverlay('SLEEP');
            timerId = setTimeout(clickLoop, currentInterval);
            return;
        }

        if (!autoScrollObserver) setupAutoScroll();
        setupOverlay(); // Ensure overlay is created if panel opened
        updateOverlay('IDLE');

        const containerSelectors = ['#kiro\\.agentPanel', '.chat-body', '.interactive-session'];
        let containers = [];
        for (const sel of containerSelectors) {
            containers.push(...queryAll(sel));
        }

        if (containers.length === 0) containers = [document];

        // Spec workflow auto-accept (separate from command trust flow)
        if (config.specAutoAcceptEnabled && handleSpecWorkflow(containers)) {
            updateOverlay('ACTIVE');
            timerId = setTimeout(clickLoop, config.pollInterval * 3);
            return;
        }

        const selectors = BUTTON_SELECTORS;
        const foundSet = new Set();
        const found = [];

        containers.forEach(container => {
            selectors.forEach(s => {
                try {
                    const elements = container.querySelectorAll(s);
                    for (const el of elements) {
                        if (!foundSet.has(el)) {
                            foundSet.add(el);
                            found.push(el);
                        }
                    }
                } catch (e) { }
            });
        });

        for (const el of found) {
            if (isAcceptButton(el)) {
                log(`Auto-clicking: "${el.textContent.trim()}"`);
                updateOverlay('ACTIVE');
                el.dispatchEvent(new MouseEvent('click', { view: window, bubbles: true, cancelable: true }));

                stats.clicks++;
                stats.timeSavedMs += TIME_SAVED.click;

                timerId = setTimeout(clickLoop, config.pollInterval * 3);
                return;
            }
        }

        timerId = setTimeout(clickLoop, currentInterval);
    }

    window.__kiroAutoStart = function (newConfig) {
        log('Starting Kiro enhancer loop (Optimized v2)...');
        config = { ...config, ...newConfig };
        if (timerId) clearTimeout(timerId);
        clickLoop();
    };

    window.__kiroAutoStop = function () {
        log('Stopping Kiro enhancer loop...');
        if (timerId) clearTimeout(timerId);
        if (autoScrollObserver) {
            autoScrollObserver.disconnect();
            autoScrollObserver = null;
        }
        if (uiOverlay) {
            uiOverlay.remove();
            uiOverlay = null;
            _overlayCloseBtn = null;
        }
    };

})();
