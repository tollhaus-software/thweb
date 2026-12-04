import {
  type MultiValueItem,
  getEntryValue,
  isFlagActive,
} from '../components/Table/MultiValueListEditor';

export interface VCardContactInput {
  id: string;
  original_id?: string;
  first_name?: string;
  first_name_for_address_list?: string;
  last_name?: string;
  phones?: MultiValueItem[];
  emails?: MultiValueItem[];
  address?: string;
  is_caregiver?: boolean;
}

export function getContactCanonicalId(contact: { original_id?: string; id: string }): string {
  return contact.original_id || contact.id;
}

export function getContactSelectionKey(contact: {
  original_id?: string;
  id: string;
  is_caregiver?: boolean;
}): string {
  const prefix = contact.is_caregiver ? 'caregiver' : 'parent';
  return `${prefix}:${getContactCanonicalId(contact)}`;
}

export function getContactDisplayName(contact: {
  first_name?: string;
  first_name_for_address_list?: string;
  last_name?: string;
}): string {
  const firstName = (contact.first_name_for_address_list || contact.first_name || '').trim();
  const lastName = (contact.last_name || '').trim();
  return [firstName, lastName].filter(Boolean).join(' ');
}

/**
 * Escapes a vCard 3.0 text value according to RFC 2426 section 2.4.2.
 */
export function escapeVCardValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\\n')
    .replace(/[\r\n]/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Folds a vCard line so no line exceeds 75 UTF-8 octets (RFC 2426 section 2.6),
 * without splitting inside a multi-byte UTF-8 character.
 */
export function foldVCardLine(line: string, maxOctets = 75): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= maxOctets) {
    return line;
  }

  const chars = Array.from(line);
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = maxOctets;

  for (const ch of chars) {
    const chBytes = encoder.encode(ch).length;
    if (currentBytes + chBytes > limit && current.length > 0) {
      parts.push(current);
      current = ch;
      currentBytes = chBytes;
      // Subsequent folded lines are prefixed with a single space (1 octet)
      limit = maxOctets - 1;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }

  if (current.length > 0) {
    parts.push(current);
  }

  return parts.join('\r\n ');
}

interface ParsedAddress {
  street: string;
  city: string;
  postalCode: string;
  country: string;
}

/**
 * Best-effort parser for German-style free-text addresses such as:
 * "Königstraße 10, 70173 Stuttgart" or "Königstraße 10\n70173 Stuttgart".
 * Falls back cleanly to placing the full string in the street component.
 */
export function parseAddressForVCard(rawAddress: string): ParsedAddress {
  const trimmed = rawAddress.trim();
  if (!trimmed) {
    return { street: '', city: '', postalCode: '', country: '' };
  }

  const segments = trimmed
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (let i = 1; i < segments.length; i += 1) {
    const match = segments[i].match(/^(\d{5})\s+(.+)$/);
    if (match) {
      const street = segments.slice(0, i).join(', ');
      const postalCode = match[1];
      const city = match[2].trim();
      const country = segments.slice(i + 1).join(', ');
      return { street, city, postalCode, country };
    }
  }

  return {
    street: segments.join(', '),
    city: '',
    postalCode: '',
    country: '',
  };
}

function getVCardPhoneType(phoneEntry: MultiValueItem): string {
  const phoneType =
    typeof phoneEntry === 'object' && phoneEntry !== null ? phoneEntry.type : 'mobile';
  if (phoneType === 'landline') {
    return 'HOME,VOICE';
  }
  if (phoneType === 'work') {
    return 'WORK,VOICE';
  }
  return 'CELL';
}

function sanitizeInlineValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function buildContactVCard(contact: VCardContactInput): string {
  const firstName = (contact.first_name_for_address_list || contact.first_name || '').trim();
  const lastName = (contact.last_name || '').trim();
  const fullName = [firstName, lastName].filter(Boolean).join(' ') || 'Kontakt';
  const canonicalId = getContactCanonicalId(contact);

  const lines: string[] = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `UID:thweb-contact-${sanitizeInlineValue(canonicalId)}`,
    `N:${escapeVCardValue(lastName)};${escapeVCardValue(firstName)};;;`,
    `FN:${escapeVCardValue(fullName)}`,
    'ORG:Tollhaus',
    'CATEGORIES:Tollhaus',
  ];

  const phones = (contact.phones || []).filter(
    (ph) => isFlagActive(ph, 'address_list', true) && getEntryValue(ph).trim().length > 0
  );
  for (const ph of phones) {
    const val = sanitizeInlineValue(getEntryValue(ph));
    if (!val) continue;
    lines.push(`TEL;TYPE=${getVCardPhoneType(ph)}:${val}`);
  }

  const emails = (contact.emails || []).filter(
    (em) => isFlagActive(em, 'address_list', true) && getEntryValue(em).trim().length > 0
  );
  for (const em of emails) {
    const val = sanitizeInlineValue(getEntryValue(em));
    if (!val) continue;
    lines.push(`EMAIL;TYPE=INTERNET:${val}`);
  }

  const rawAddress = (contact.address || '').trim();
  if (rawAddress) {
    const { street, city, postalCode, country } = parseAddressForVCard(rawAddress);
    lines.push(
      `ADR;TYPE=HOME:;;${escapeVCardValue(street)};${escapeVCardValue(city)};;${escapeVCardValue(postalCode)};${escapeVCardValue(country)}`
    );
  }

  lines.push('END:VCARD');

  return `${lines.map((line) => foldVCardLine(line)).join('\r\n')}\r\n`;
}

export function buildVCardBundle(contacts: VCardContactInput[]): string {
  const seen = new Set<string>();
  const cards: string[] = [];

  for (const contact of contacts) {
    const key = getContactSelectionKey(contact);
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push(buildContactVCard(contact));
  }

  return cards.join('');
}

export function getVCardFilename(contacts: VCardContactInput[]): string {
  if (contacts.length === 1) {
    const displayName = getContactDisplayName(contacts[0]);
    const sanitized = Array.from(displayName)
      .filter((ch) => ch.charCodeAt(0) >= 32)
      .join('')
      .replace(/[\\/:*?"<>|]/g, '')
      .replace(/\s+/g, '_')
      .replace(/^_+|_+$/g, '');
    return `${sanitized || 'kontakt'}.vcf`;
  }
  return 'Tollhaus_Kontakte.vcf';
}

export function downloadContactsVCard(contacts: VCardContactInput[]): void {
  if (contacts.length === 0) return;

  const content = buildVCardBundle(contacts);
  if (!content) return;

  const filename = getVCardFilename(contacts);
  const blob = new Blob([content], { type: 'text/vcard;charset=utf-8' });
  const url = window.URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();

  // Delay revocation so mobile Safari / WebKit has time to consume the blob URL
  window.setTimeout(() => {
    window.URL.revokeObjectURL(url);
  }, 10000);
}
