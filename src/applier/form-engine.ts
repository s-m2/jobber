
import type {
  AriaElement,
  AriaSnapshot,
  FormEngineResult,
  FormMapping,
  PendingQuestion,
  QAMemoryItem,
} from './types.js';

export type { AriaElement, AriaSnapshot } from './types.js';


function buildProfileAnswers(contact: {
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  location?: string | null;
}): { firstName?: string; lastName?: string; fullName?: string; email?: string; phone?: string; location?: string } {
  const fullName = (contact.fullName ?? '').trim();
  const parts = fullName.split(/\s+/).filter(Boolean);
  const firstName = parts[0] ?? undefined;
  const lastName = parts.length > 1 ? parts.slice(1).join(' ') : undefined;

  return {
    firstName,
    lastName,
    fullName: fullName || undefined,
    email: contact.email ?? undefined,
    phone: contact.phone ?? undefined,
    location: contact.location ?? undefined,
  };
}


function buildQaMemoryLookup(
  preferenceItems: QAMemoryItem[],
  dbItems: QAMemoryItem[]
): Map<string, string> {
  const lookup = new Map<string, string>();
  for (const item of preferenceItems) {
    lookup.set(normalizeQuestion(item.question), item.answer);
  }
  for (const item of dbItems) {
    lookup.set(normalizeQuestion(item.question), item.answer);
  }
  return lookup;
}

function normalizeQuestion(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fieldLabel(label: string): string {
  return label.toLowerCase().trim();
}


function resolveField(
  element: AriaElement,
  profile: { firstName?: string; lastName?: string; fullName?: string; email?: string; phone?: string; location?: string },
  qaMemory: Map<string, string>
): { answer: string; source: FormMapping['source'] } | null {
  const label = fieldLabel(element.name);
  const _role = (element.role ?? '').toLowerCase();


  if (nameKeywords.some((k) => label.includes(k))) {
    if (label.includes('first') && profile.firstName) {
      return { answer: profile.firstName, source: 'profile' };
    }
    if (label.includes('last') && profile.lastName) {
      return { answer: profile.lastName, source: 'profile' };
    }
    if (profile.fullName) {
      return { answer: profile.fullName, source: 'profile' };
    }
  }

  if (label.includes('email') || label.includes('e-mail') || label.includes('email address')) {
    if (profile.email) return { answer: profile.email, source: 'profile' };
  }

  if (label.includes('phone') || label.includes('tel') || label.includes('mobile') || label.includes('cell')) {
    if (profile.phone) return { answer: profile.phone, source: 'profile' };
  }

  if (
    label.includes('address') ||
    label.includes('location') ||
    label.includes('city') ||
    label.includes('zip') ||
    label.includes('postal') ||
    label.includes('country')
  ) {
    if (profile.location) return { answer: profile.location, source: 'profile' };
  }


  const normalizedLabel = normalizeQuestion(element.name);
  for (const [question, answer] of qaMemory) {
    if (question && normalizedLabel.includes(question)) {
      return { answer, source: 'qaMemory' };
    }
    const words = question.split(/\s+/).filter((w) => w.length > 3);
    if (words.length > 0 && words.every((w) => normalizedLabel.includes(w))) {
      return { answer, source: 'qaMemory' };
    }
  }

  return null;
}


const nameKeywords = ['name', 'firstname', 'lastname', 'full name', 'your name', 'applicant'];


const requiredKeywords = ['required', 'asterisk', 'mandatory'];


export function runFormEngine(
  snapshot: AriaSnapshot,
  profile: NonNullable<Parameters<typeof buildProfileAnswers>[0]>,
  preferenceQa: QAMemoryItem[] = [],
  dbQa: QAMemoryItem[] = []
): FormEngineResult {
  const profileAnswers = buildProfileAnswers(profile);
  const qaMemory = buildQaMemoryLookup(preferenceQa, dbQa);

  const mappings: FormMapping[] = [];
  const pendingQuestions: PendingQuestion[] = [];

  for (const element of snapshot.elements) {
    const resolved = resolveField(element, profileAnswers, qaMemory);

    if (resolved) {
      mappings.push({
        fieldRef: element.ref,
        fieldLabel: element.name,
        answer: resolved.answer,
        source: resolved.source,
        resolved: true,
      });
      continue;
    }

    const isRequired = element.required ?? requiredKeywords.some((k) => fieldLabel(element.name).includes(k));

    if (isRequired) {
      pendingQuestions.push({
        fieldRef: element.ref,
        fieldLabel: element.name,
        question: element.name,
        fieldType: element.type ?? 'text',
        required: true,
        options: element.options,
      });
    }

    mappings.push({
      fieldRef: element.ref,
      fieldLabel: element.name,
      answer: '',
      source: 'skipped',
      resolved: false,
    });
  }

  return {
    mappings,
    pendingQuestions,
    fullyResolved: pendingQuestions.length === 0,
  };
}

export { buildProfileAnswers, buildQaMemoryLookup, resolveField, normalizeQuestion };
