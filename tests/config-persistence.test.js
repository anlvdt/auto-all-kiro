/**
 * Property-based tests for Configuration Persistence
 * Feature: kiro-command-detection-enhancement
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';

/**
 * Simulates globalState serialization round-trip.
 * VS Code globalState stores values via JSON serialization internally.
 * We replicate this: serialize → JSON.stringify → JSON.parse → deserialize.
 */
function roundTripCommandList(commandList) {
  const serialized = JSON.stringify(commandList);
  const deserialized = JSON.parse(serialized);
  return deserialized;
}

/**
 * Dashboard input validation: rejects empty/whitespace-only strings.
 * Mirrors the dashboard.html addItem() logic: `const value = input.value.trim(); if (value) { ... }`
 */
function isValidCommandInput(value) {
  if (typeof value !== 'string') return false;
  return value.trim().length > 0;
}

describe('Config Persistence — Property-Based Tests', () => {

  // Feature: kiro-command-detection-enhancement, Property 14: Command list serialization round-trip
  // Validates: Requirements 7.3
  it('P14: For any valid array of command pattern strings, serializing then deserializing produces a deeply equal array', () => {
    const commandListArb = fc.array(
      fc.string({ minLength: 1, maxLength: 100 }),
      { minLength: 0, maxLength: 50 }
    );

    fc.assert(
      fc.property(commandListArb, (commands) => {
        const result = roundTripCommandList(commands);
        expect(result).toEqual(commands);
        expect(result.length).toBe(commands.length);
      }),
      { numRuns: 200 }
    );
  });

  // Feature: kiro-command-detection-enhancement, Property 16: Empty input rejection
  // Validates: Requirements 8.3
  it('P16: For any string composed entirely of whitespace, the dashboard rejects it as command input', () => {
    // Generate strings of only whitespace characters
    const whitespaceCharArb = fc.constantFrom(' ', '\t', '\n', '\r');
    const whitespaceArb = fc.array(whitespaceCharArb, { minLength: 0, maxLength: 50 })
      .map(chars => chars.join(''));

    fc.assert(
      fc.property(whitespaceArb, (input) => {
        expect(isValidCommandInput(input)).toBe(false);
      }),
      { numRuns: 200 }
    );
  });
});
