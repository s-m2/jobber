// ============================================================================
// Tests — Applier Form-Filling Engine
// ============================================================================

import { describe, it, expect } from 'vitest';
import { runFormEngine, type AriaSnapshot, type AriaElement } from '../src/applier/form-engine.js';

const profile = {
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: '+1 555-0100',
  location: 'Krakow, Poland',
};

function element(overrides: Partial<AriaElement> = {}): AriaElement {
  return {
    ref: 'e1',
    role: 'textbox',
    name: '',
    value: '',
    required: false,
    options: [],
    ...overrides,
  };
}

function snapshot(elements: AriaElement[]): AriaSnapshot {
  return { tabId: 'tab-1', url: 'https://example.com/apply', title: 'Apply', elements };
}

describe('runFormEngine — profile contact fields', () => {
  it('resolves full name from profile', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'Full name', ref: 'e1' })]),
      profile
    );
    const mapping = result.mappings.find((m) => m.fieldRef === 'e1');
    expect(mapping?.answer).toBe('Ada Lovelace');
    expect(mapping?.source).toBe('profile');
    expect(mapping?.resolved).toBe(true);
  });

  it('resolves first name when label says "First name"', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'First name', ref: 'e1' })]),
      profile
    );
    expect(result.mappings[0]?.answer).toBe('Ada');
    expect(result.mappings[0]?.source).toBe('profile');
  });

  it('resolves last name when label says "Last name"', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'Last name', ref: 'e1' })]),
      profile
    );
    expect(result.mappings[0]?.answer).toBe('Lovelace');
  });

  it('resolves email', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'Email address', ref: 'e1' })]),
      profile
    );
    expect(result.mappings[0]?.answer).toBe('ada@example.com');
  });

  it('resolves phone', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'Phone number', ref: 'e1' })]),
      profile
    );
    expect(result.mappings[0]?.answer).toBe('+1 555-0100');
  });

  it('resolves location / address', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'Home address', ref: 'e1' })]),
      profile
    );
    expect(result.mappings[0]?.answer).toBe('Krakow, Poland');
  });

  it('resolves multiple fields from profile in one snapshot', () => {
    const result = runFormEngine(
      snapshot([
        element({ name: 'First name', ref: 'e1' }),
        element({ name: 'Email', ref: 'e2' }),
        element({ name: 'Phone', ref: 'e3' }),
        element({ name: 'Location', ref: 'e4' }),
      ]),
      profile
    );
    expect(result.mappings.map((m) => m.answer)).toEqual(['Ada', 'ada@example.com', '+1 555-0100', 'Krakow, Poland']);
    expect(result.fullyResolved).toBe(true);
  });
});

describe('runFormEngine — qaMemory screening defaults', () => {
  const preferenceQa = [
    { question: 'Why do you want to work here?', answer: 'I admire the company mission.' },
    { question: 'What is your notice period?', answer: '2 weeks' },
  ];

  it('resolves a known screening question from preferences', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'Why do you want to work here?', ref: 'e1', required: true })]),
      profile,
      preferenceQa
    );
    expect(result.mappings[0]?.answer).toBe('I admire the company mission.');
    expect(result.mappings[0]?.source).toBe('qaMemory');
    expect(result.fullyResolved).toBe(true);
  });

  it('does not match an unknown question', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'What is your favorite color?', ref: 'e1', required: true })]),
      profile,
      preferenceQa
    );
    expect(result.mappings[0]?.resolved).toBe(false);
    expect(result.pendingQuestions.length).toBe(1);
    expect(result.pendingQuestions[0]?.fieldLabel).toBe('What is your favorite color?');
    expect(result.pendingQuestions[0]?.required).toBe(true);
    expect(result.fullyResolved).toBe(false);
  });
});

describe('runFormEngine — DB qaMemory overrides preferences', () => {
  const preferenceQa = [{ question: 'Notice period', answer: '1 month' }];
  const dbQa = [{ question: 'Notice period', answer: '2 weeks (DB)' }];

  it('prefers DB-backed answer over preferences answer', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'Notice period', ref: 'e1' })]),
      profile,
      preferenceQa,
      dbQa
    );
    expect(result.mappings[0]?.answer).toBe('2 weeks (DB)');
    expect(result.mappings[0]?.source).toBe('qaMemory');
  });
});

describe('runFormEngine — pending questions', () => {
  it('flags unknown required fields as pending questions', () => {
    const result = runFormEngine(
      snapshot([
        element({ name: 'Salary expectation', ref: 'e1', required: true, type: 'text' }),
        element({ name: 'Years of experience', ref: 'e2', required: true, type: 'number' }),
      ]),
      profile
    );
    expect(result.pendingQuestions).toHaveLength(2);
    expect(result.pendingQuestions[0]?.fieldLabel).toBe('Salary expectation');
    expect(result.pendingQuestions[0]?.required).toBe(true);
    expect(result.pendingQuestions[1]?.fieldLabel).toBe('Years of experience');
    expect(result.fullyResolved).toBe(false);
  });

  it('skips unknown non-required fields instead of flagging them', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'Optional comment', ref: 'e1', required: false })]),
      profile
    );
    expect(result.pendingQuestions).toHaveLength(0);
    const mapping = result.mappings[0];
    expect(mapping?.source).toBe('skipped');
    expect(mapping?.resolved).toBe(false);
    expect(mapping?.answer).toBe('');
    expect(result.fullyResolved).toBe(true);
  });

  it('marks required pending questions even when no profile match exists', () => {
    const result = runFormEngine(
      snapshot([element({ name: 'Cover letter', ref: 'e1', required: true })]),
      { fullName: '', email: '', phone: '', location: '' }
    );
    expect(result.pendingQuestions).toHaveLength(1);
    expect(result.pendingQuestions[0]?.question).toBe('Cover letter');
    expect(result.fullyResolved).toBe(false);
  });

  it('includes options on pending questions for select fields', () => {
    const result = runFormEngine(
      snapshot([
        element({ name: 'Department', ref: 'e1', required: true, type: 'select', options: ['Engineering', 'Product'] }),
      ]),
      profile
    );
    expect(result.pendingQuestions[0]?.fieldType).toBe('select');
    expect(result.pendingQuestions[0]?.options).toEqual(['Engineering', 'Product']);
  });
});

describe('runFormEngine — empty snapshot', () => {
  it('returns an empty result with fullyResolved true', () => {
    const result = runFormEngine(snapshot([]), profile);
    expect(result.mappings).toHaveLength(0);
    expect(result.pendingQuestions).toHaveLength(0);
    expect(result.fullyResolved).toBe(true);
  });
});
