/**
 * Property-based tests for Status Overlay
 * Feature: kiro-command-detection-enhancement
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { JSDOM } from 'jsdom';

// --- Re-implement overlay functions matching full_cdp_script.js logic ---

function injectStyles(doc) {
  const style = doc.createElement('style');
  style.id = 'kiro-auto-styles';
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
  `;
  doc.head.appendChild(style);
  return style;
}

function setupOverlay(doc) {
  const overlay = doc.createElement('div');
  overlay.id = 'kiro-auto-overlay';

  Object.assign(overlay.style, {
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
    display: 'flex',
    flexDirection: 'column',
    gap: '4px'
  });
  doc.body.appendChild(overlay);
  return overlay;
}

function updateOverlay(overlay, status, stats) {
  if (!overlay) return;
  overlay.className = `kiro-state-${status.toLowerCase()}`;
  const timeSavedSec = (stats.timeSavedMs / 1000).toFixed(1);

  overlay.innerHTML = `
    <div style="display: flex; align-items: center; gap: 8px;">
      <span class="kiro-dot" style="display: inline-block; width: 8px; height: 8px; border-radius: 50%;"></span>
      <span style="color: var(--vscode-textLink-foreground); font-weight: bold;">Kiro Enhancer: ${status}</span>
    </div>
    <div style="color: var(--vscode-descriptionForeground); font-size: 11px; font-weight: normal; margin-top: 2px;">
      ▶ Clicks: <span style="color: var(--vscode-editor-foreground); font-weight: 600;">${stats.clicks}</span> | 
      ⏱ Saved: <span style="color: var(--vscode-editor-foreground); font-weight: 600;">${timeSavedSec}s</span>
    </div>
  `;
}

// Regex to detect hardcoded color values (hex, rgb, rgba) — NOT inside var() references
const HARDCODED_COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\s*\(/;

/**
 * Collects all inline style strings and textContent from an element tree,
 * plus the injected stylesheet text, to check for hardcoded colors.
 */
function collectAllColorStrings(doc) {
  const strings = [];

  // Collect injected stylesheet
  const styleEl = doc.getElementById('kiro-auto-styles');
  if (styleEl) strings.push(styleEl.textContent);

  // Collect overlay inline styles and innerHTML
  const overlay = doc.getElementById('kiro-auto-overlay');
  if (overlay) {
    strings.push(overlay.getAttribute('style') || '');
    strings.push(overlay.innerHTML);
  }
  return strings;
}

// --- Property-Based Tests ---

describe('Status Overlay — Property-Based Tests', () => {

  // Feature: kiro-command-detection-enhancement, Property 11: CSS variable-only styling
  // Validates: Requirements 5.1
  it('P11: For any overlay state, all color values use CSS variables and contain no hardcoded hex/rgb/rgba', () => {
    const statusArb = fc.constantFrom('IDLE', 'ACTIVE', 'SLEEP');
    const clicksArb = fc.nat({ max: 100000 });
    const timeSavedArb = fc.nat({ max: 10000000 });

    fc.assert(
      fc.property(statusArb, clicksArb, timeSavedArb, (status, clicks, timeSavedMs) => {
        const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>');
        const doc = dom.window.document;

        injectStyles(doc);
        const overlay = setupOverlay(doc);
        updateOverlay(overlay, status, { clicks, timeSavedMs });

        const allStrings = collectAllColorStrings(doc);
        for (const str of allStrings) {
          expect(str).not.toMatch(HARDCODED_COLOR_RE);
        }
      }),
      { numRuns: 100 }
    );
  });

  // Feature: kiro-command-detection-enhancement, Property 12: Overlay stats accuracy
  // Validates: Requirements 5.4
  it('P12: For any stats, overlay innerHTML contains exact click count and formatted time saved', () => {
    const statusArb = fc.constantFrom('IDLE', 'ACTIVE', 'SLEEP');
    const clicksArb = fc.nat({ max: 100000 });
    const timeSavedArb = fc.nat({ max: 10000000 });

    fc.assert(
      fc.property(statusArb, clicksArb, timeSavedArb, (status, clicks, timeSavedMs) => {
        const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>');
        const doc = dom.window.document;

        const overlay = setupOverlay(doc);
        updateOverlay(overlay, status, { clicks, timeSavedMs });

        const html = overlay.innerHTML;
        const expectedTimeSaved = (timeSavedMs / 1000).toFixed(1);

        expect(html).toContain(String(clicks));
        expect(html).toContain(`${expectedTimeSaved}s`);
      }),
      { numRuns: 100 }
    );
  });
});
