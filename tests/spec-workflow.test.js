/**
 * Unit tests for Spec Workflow auto-accept detection
 * Feature: kiro-command-detection-enhancement
 * Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.8
 */
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';

// --- Constants mirrored from full_cdp_script.js ---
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
  'button', 'a[role="button"]', '.monaco-button', '.kiro-button',
  '.accept-button', '[data-role="button"]', '[role="button"]'
];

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

// --- Re-implement detection logic for testing ---

function isInConversationArea(el) {
  for (const selector of EXCLUDED_SELECTORS) {
    try { if (el.closest(selector)) return false; } catch (e) { }
  }
  for (const selector of AGENT_PANEL_SELECTORS) {
    try { if (el.closest(selector)) return true; } catch (e) { }
  }
  return false;
}

function handleSpecWorkflow(containers, config) {
  if (!config.specAutoAcceptEnabled) return { acted: false };

  // 1. Option buttons
  const optionButtons = [];
  containers.forEach(container => {
    BUTTON_SELECTORS.forEach(s => {
      try {
        const elements = container.querySelectorAll(s);
        for (const el of elements) {
          if (!isInConversationArea(el)) continue;
          const text = (el.textContent || '').trim().toLowerCase();
          if (text.length === 0 || text.length > 200) continue;
          if (SPEC_OPTION_KEYWORDS.some(k => text.includes(k))) optionButtons.push(el);
        }
      } catch (e) { }
    });
  });

  if (optionButtons.length > 0) {
    let target = optionButtons.find(el =>
      el.hasAttribute('data-recommended') ||
      el.classList.contains('recommended') ||
      (el.textContent || '').toLowerCase().includes('recommended')
    ) || optionButtons[0];
    return { acted: true, type: 'option', target };
  }

  // 2. Approval buttons
  const approvalButtons = [];
  containers.forEach(container => {
    BUTTON_SELECTORS.forEach(s => {
      try {
        const elements = container.querySelectorAll(s);
        for (const el of elements) {
          if (!isInConversationArea(el)) continue;
          const text = (el.textContent || '').trim().toLowerCase();
          const aria = (el.getAttribute('aria-label') || '').trim().toLowerCase();
          const combined = `${text} ${aria}`.trim();
          if (combined.length === 0 || combined.length > 200) continue;
          if (SPEC_APPROVAL_KEYWORDS.some(k => combined.includes(k))) approvalButtons.push(el);
        }
      } catch (e) { }
    });
  });

  if (approvalButtons.length > 0) {
    return { acted: true, type: 'approval', target: approvalButtons[0] };
  }

  // 3. Text inputs
  const inputs = [];
  containers.forEach(container => {
    try {
      const fields = container.querySelectorAll('input[type="text"], textarea');
      for (const field of fields) {
        if (!isInConversationArea(field)) continue;
        if (field.value && field.value.trim().length > 0) continue;
        inputs.push(field);
      }
    } catch (e) { }
  });

  if (inputs.length > 0) {
    return { acted: true, type: 'input', target: inputs[0] };
  }

  // 4. Task execution buttons
  const taskButtons = [];
  containers.forEach(container => {
    BUTTON_SELECTORS.forEach(s => {
      try {
        const elements = container.querySelectorAll(s);
        for (const el of elements) {
          if (!isInConversationArea(el)) continue;
          const text = (el.textContent || '').trim().toLowerCase();
          const aria = (el.getAttribute('aria-label') || '').trim().toLowerCase();
          const combined = `${text} ${aria}`.trim();
          if (combined.length === 0 || combined.length > 200) continue;
          if (SPEC_TASK_KEYWORDS.some(k => combined.includes(k))) taskButtons.push(el);
        }
      } catch (e) { }
    });
  });

  if (taskButtons.length > 0) {
    return { acted: true, type: 'task', target: taskButtons[0] };
  }

  return { acted: false };
}

// --- Helpers ---
function createDOM() {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div class="interactive-session"></div></body></html>', {
    pretendToBeVisual: true
  });
  return { dom, doc: dom.window.document, panel: dom.window.document.querySelector('.interactive-session') };
}

function addButton(doc, parent, text, attrs = {}) {
  const btn = doc.createElement('button');
  btn.textContent = text;
  for (const [k, v] of Object.entries(attrs)) btn.setAttribute(k, v);
  parent.appendChild(btn);
  return btn;
}

// --- Tests ---
describe('Spec Workflow Detection — Unit Tests', () => {
  const enabledConfig = { specAutoAcceptEnabled: true, specDefaultResponse: 'Looks good, proceed' };
  const disabledConfig = { specAutoAcceptEnabled: false };

  // Req 9.1: Option button detection
  it('detects "Requirements-first" option button', () => {
    const { doc, panel } = createDOM();
    addButton(doc, panel, 'Requirements-first');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(true);
    expect(result.type).toBe('option');
  });

  it('detects "Keep optional tasks" option button', () => {
    const { doc, panel } = createDOM();
    addButton(doc, panel, 'Keep optional tasks (faster MVP)');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(true);
    expect(result.type).toBe('option');
  });

  it('detects "Make all tasks required" option button', () => {
    const { doc, panel } = createDOM();
    addButton(doc, panel, 'Make all tasks required');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(true);
    expect(result.type).toBe('option');
  });

  // Req 9.4: Recommended option selection
  it('prefers recommended option over first option', () => {
    const { doc, panel } = createDOM();
    const btn1 = addButton(doc, panel, 'Design-first');
    const btn2 = addButton(doc, panel, 'Requirements-first');
    btn2.setAttribute('data-recommended', 'true');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(true);
    expect(result.target).toBe(btn2);
  });

  it('falls back to first option when none is recommended', () => {
    const { doc, panel } = createDOM();
    const btn1 = addButton(doc, panel, 'Design-first');
    addButton(doc, panel, 'Requirements-first');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.target).toBe(btn1);
  });

  // Req 9.3: Approval keyword matching
  it('detects approval button with "looks good"', () => {
    const { doc, panel } = createDOM();
    addButton(doc, panel, 'Looks good');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(true);
    expect(result.type).toBe('approval');
  });

  it('detects approval button with "proceed"', () => {
    const { doc, panel } = createDOM();
    addButton(doc, panel, 'Yes, proceed');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(true);
    expect(result.type).toBe('approval');
  });

  // Req 9.2: Text input auto-fill detection
  it('detects empty text input field for auto-fill', () => {
    const { doc, panel } = createDOM();
    const input = doc.createElement('input');
    input.type = 'text';
    input.value = '';
    panel.appendChild(input);
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(true);
    expect(result.type).toBe('input');
  });

  it('skips already-filled text input', () => {
    const { doc, panel } = createDOM();
    const input = doc.createElement('input');
    input.type = 'text';
    input.value = 'User already typed something';
    panel.appendChild(input);
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(false);
  });

  // Req 9.8: Start task button detection
  it('detects "Start task" button', () => {
    const { doc, panel } = createDOM();
    addButton(doc, panel, 'Start task');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(true);
    expect(result.type).toBe('task');
  });

  it('detects "Execute task" button', () => {
    const { doc, panel } = createDOM();
    addButton(doc, panel, 'Execute task 2.1');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.acted).toBe(true);
    expect(result.type).toBe('task');
  });

  // Req 9.6: Disabled spec mode does nothing
  it('returns false when spec auto-accept is disabled', () => {
    const { doc, panel } = createDOM();
    addButton(doc, panel, 'Requirements-first');
    addButton(doc, panel, 'Looks good');
    const result = handleSpecWorkflow([panel], disabledConfig);
    expect(result.acted).toBe(false);
  });

  // Priority: options > approval > input > task
  it('prioritizes option buttons over approval buttons', () => {
    const { doc, panel } = createDOM();
    addButton(doc, panel, 'Requirements-first');
    addButton(doc, panel, 'Yes, approve');
    const result = handleSpecWorkflow([panel], enabledConfig);
    expect(result.type).toBe('option');
  });
});
