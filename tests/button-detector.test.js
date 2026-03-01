/**
 * Property-based tests for Button Detector
 * Feature: kiro-command-detection-enhancement
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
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

const ACTION_KEYWORDS = [
  'run', 'accept', 'apply', 'execute', 'continue',
  'proceed', 'approve', 'keep going',
  'chạy', 'chấp nhận', 'thực thi', 'tiếp tục'
];

const REJECTION_KEYWORDS = [
  'reject', 'deny', 'cancel', 'skip', 'dismiss',
  'revert', 'undo', 'từ chối', 'hủy', 'bỏ qua'
];

// --- Re-implement core detection functions for testing (same logic as full_cdp_script.js) ---

function isInConversationArea(el) {
  for (const selector of EXCLUDED_SELECTORS) {
    try { if (el.closest(selector)) return false; } catch (e) { }
  }
  for (const selector of AGENT_PANEL_SELECTORS) {
    try { if (el.closest(selector)) return true; } catch (e) { }
  }
  return false;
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
    if (a.includes(' ')) return combined.includes(a);
    const re = new RegExp('\\b' + a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
    return re.test(combined);
  });
  if (!isActionMatch) return false;

  // Skip command trust validation in these tests (tested separately in trust-engine.test.js)
  // Only test the button detection pipeline here

  const style = el.ownerDocument.defaultView.getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  return style.display !== 'none' && rect.width > 0 && !el.disabled && style.visibility !== 'hidden';
}

// --- Helpers ---

/**
 * Creates a fresh JSDOM with an Agent Panel container and returns { document, window, agentPanel }
 */
function createDOM() {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <div id="workbench">
      <div class="interactive-session">
      </div>
    </div>
  </body></html>`, { pretendToBeVisual: true });
  const doc = dom.window.document;
  const agentPanel = doc.querySelector('.interactive-session');
  return { dom, document: doc, window: dom.window, agentPanel };
}

/**
 * Creates a visible button element inside the given parent with specified text/attributes.
 */
function createButton(doc, parent, { textContent, ariaLabel, title } = {}) {
  const btn = doc.createElement('button');
  if (textContent) btn.textContent = textContent;
  if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
  if (title) btn.setAttribute('title', title);
  // jsdom doesn't compute layout, so we mock getBoundingClientRect
  btn.getBoundingClientRect = () => ({ width: 80, height: 30, top: 0, left: 0, right: 80, bottom: 30 });
  parent.appendChild(btn);
  return btn;
}

// --- Property-Based Tests ---

describe('Button Detector — Property-Based Tests', () => {

  // Feature: kiro-command-detection-enhancement, Property 1: Action keyword detection
  // Validates: Requirements 1.1, 1.2
  it('P1: For any action keyword placed in textContent, aria-label, or title of a button inside Agent Panel, isAcceptButton returns true', () => {
    const keywordArb = fc.constantFrom(...ACTION_KEYWORDS);
    // Which attribute to place the keyword in
    const attrArb = fc.constantFrom('textContent', 'ariaLabel', 'title');

    fc.assert(
      fc.property(keywordArb, attrArb, (keyword, attr) => {
        const { document: doc, agentPanel } = createDOM();

        const opts = {};
        if (attr === 'textContent') opts.textContent = keyword;
        else if (attr === 'ariaLabel') opts.ariaLabel = keyword;
        else if (attr === 'title') opts.title = keyword;

        const btn = createButton(doc, agentPanel, opts);
        expect(isAcceptButton(btn)).toBe(true);
      }),
      { numRuns: 100 }
    );
  });

  // Feature: kiro-command-detection-enhancement, Property 2: Exclusion zone enforcement
  // Validates: Requirements 1.3, 3.2
  it('P2: For any button inside an excluded zone, isInConversationArea returns false regardless of text', () => {
    // Use excluded selectors that are simple class/id based (skip complex :not(:has()) selector)
    const simpleExcludedConfigs = [
      { tag: 'div', attrs: { id: 'workbench.parts.editor' } },
      { tag: 'div', attrs: { class: 'editor-widget' } },
      { tag: 'div', attrs: { class: 'suggest-widget' } },
      { tag: 'div', attrs: { class: 'editor-actions' } },
      { tag: 'div', attrs: { id: 'workbench.parts.activitybar' } },
      { tag: 'div', attrs: { id: 'workbench.parts.statusbar' } },
      { tag: 'div', attrs: { class: 'notifications-center' } },
      { tag: 'div', attrs: { class: 'quick-input-widget' } },
    ];

    const excludedArb = fc.constantFrom(...simpleExcludedConfigs);
    const keywordArb = fc.constantFrom(...ACTION_KEYWORDS);

    fc.assert(
      fc.property(excludedArb, keywordArb, (excludedConfig, keyword) => {
        const dom = new JSDOM(`<!DOCTYPE html><html><body></body></html>`, { pretendToBeVisual: true });
        const doc = dom.window.document;

        // Create excluded zone container
        const excludedZone = doc.createElement(excludedConfig.tag);
        for (const [key, val] of Object.entries(excludedConfig.attrs)) {
          excludedZone.setAttribute(key, val);
        }
        doc.body.appendChild(excludedZone);

        // Put a button with an action keyword inside the excluded zone
        const btn = doc.createElement('button');
        btn.textContent = keyword;
        excludedZone.appendChild(btn);

        expect(isInConversationArea(btn)).toBe(false);
      }),
      { numRuns: 100 }
    );
  });

  // Feature: kiro-command-detection-enhancement, Property 3: Rejection keyword exclusion
  // Validates: Requirements 1.4
  it('P3: For any button whose combined text contains a rejection keyword, isAcceptButton returns false even if it also contains an action keyword', () => {
    const rejectionArb = fc.constantFrom(...REJECTION_KEYWORDS);
    const actionArb = fc.constantFrom(...ACTION_KEYWORDS);

    fc.assert(
      fc.property(rejectionArb, actionArb, (rejection, action) => {
        const { document: doc, agentPanel } = createDOM();

        // Combined text has both action and rejection keywords
        const combinedText = `${action} ${rejection}`;
        const btn = createButton(doc, agentPanel, { textContent: combinedText });

        expect(isAcceptButton(btn)).toBe(false);
      }),
      { numRuns: 100 }
    );
  });

});
