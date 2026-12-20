export interface MergedTimelineEntry {
  id: string;
  date: string;
  timestampMs: number;
  text: string;
  author: string;
  source: 'call_center' | 'note' | 'system';
  callType?: string;
  status?: string;
  service?: string;
  comeFrom?: string;
}

export interface MergeMemberTimelineInput {
  inlineComments?: any[] | null;
  subComments?: any[] | null;
  interactions?: any[] | null;
  callCenterLogs?: any[] | null;
  legacyNotes?: string | null;
  lastCall?: {
    text?: string;
    date?: string;
    author?: string;
    type?: string;
    outcome?: string;
  } | null;
}

/**
 * Normalizes `YYYY-MM-DD HH:mm:ss`, `DD-MM-YYYY HH:mm:ss`, and ISO dates into epoch milliseconds
 * so Call Center rows and member notes sort deterministically newest-first.
 */
export function parseTimelineTimestampMs(raw?: string | number | null): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw || '').trim();
  if (!s) return 0;

  // DD-MM-YYYY or DD-MM-YYYY HH:mm:ss
  const dmyMatch = s.match(/^(\d{2})-(\d{2})-(\d{4})(?:[\sT]+(\d{2}:\d{2}(?::\d{2})?))?$/);
  if (dmyMatch) {
    const [, dd, mm, yyyy, timePart] = dmyMatch;
    const isoLike = `${yyyy}-${mm}-${dd}T${timePart ? (timePart.length === 5 ? `${timePart}:00` : timePart) : '00:00:00'}`;
    const ms = Date.parse(isoLike);
    return Number.isFinite(ms) ? ms : 0;
  }

  // YYYY-MM-DD HH:mm:ss -> YYYY-MM-DDTHH:mm:ss
  const ymdSpace = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?$/.test(s)
    ? s.replace(' ', 'T')
    : s;
  const parsed = Date.parse(ymdSpace);
  return Number.isFinite(parsed) ? parsed : 0;
}

function stripCallCenterDecorators(raw?: string | null): string {
  return String(raw || '')
    .replace(/^\[Call Center(?:\s*·\s*([^\]]+))?\]\s*/i, '')
    .replace(/\s*\((Answered|Not Interested|No Answer|Interested|Social Media|Follow Up|Call Later)\s+by\s+[^)]+\)\s*$/i, '')
    .replace(/\r\n/g, '\n')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDedupKey(dateStr: string, bodyText: string): string {
  const ms = parseTimelineTimestampMs(dateStr);
  const day = ms > 0 ? new Date(ms).toISOString().slice(0, 10) : String(dateStr || '').slice(0, 10);
  const cleanedBody = stripCallCenterDecorators(bodyText).toLowerCase();
  return `${day}|${cleanedBody}`;
}

export function mergeMemberTimelineEntries(input: MergeMemberTimelineInput): MergedTimelineEntry[] {
  const deduped = new Map<string, MergedTimelineEntry>();

  const upsertEntry = (candidate: MergedTimelineEntry) => {
    const cleanText = String(candidate.text || '').replace(/\r\n/g, '\n').trim();
    if (!cleanText) return;
    const key = normalizeDedupKey(candidate.date, cleanText);
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, {
        ...candidate,
        text: stripCallCenterDecorators(cleanText) || cleanText,
        timestampMs: candidate.timestampMs || parseTimelineTimestampMs(candidate.date),
      });
      return;
    }

    // Prefer the entry with fuller timestamp, richer Call Center metadata, and specific staff author
    const existingHasTime = /\d{2}:\d{2}/.test(existing.date);
    const candidateHasTime = /\d{2}:\d{2}/.test(candidate.date);
    const nextDate =
      (!existingHasTime && candidateHasTime) || (!existing.date && candidate.date)
        ? candidate.date
        : existing.date;
    const nextTs = Math.max(existing.timestampMs, candidate.timestampMs, parseTimelineTimestampMs(nextDate));
    const candidateGenericAuthor = /^(staff|call center|redgits history|system)$/i.test(candidate.author);
    const existingGenericAuthor = /^(staff|call center|redgits history|system)$/i.test(existing.author);
    const nextAuthor =
      existingGenericAuthor && !candidateGenericAuthor && candidate.author
        ? candidate.author
        : existing.author || candidate.author || 'Staff';

    const candStripped = stripCallCenterDecorators(cleanText) || cleanText;
    const nextText = candStripped.length > existing.text.length ? candStripped : existing.text;

    deduped.set(key, {
      ...existing,
      date: nextDate,
      timestampMs: nextTs,
      author: nextAuthor,
      text: nextText,
      source: existing.source === 'call_center' || candidate.source === 'call_center' ? 'call_center' : existing.source,
      callType: existing.callType || candidate.callType,
      status: existing.status || candidate.status,
      service: existing.service || candidate.service,
      comeFrom: existing.comeFrom || candidate.comeFrom,
    });
  };

  // 1. Subcollection comments (highest fidelity synced Call Center + native subcollection notes)
  if (Array.isArray(input.subComments)) {
    for (let i = 0; i < input.subComments.length; i++) {
      const c = input.subComments[i];
      if (!c) continue;
      const rawText = String(c.text || '');
      const prefixMatch = rawText.match(/^\[Call Center\s*·\s*([^\]]+)\]/i);
      const isCallCenter =
        String(c.source || '').toLowerCase().includes('call center') ||
        Boolean(c.callType) ||
        Boolean(prefixMatch);
      upsertEntry({
        id: c.id || `sub-c-${i}`,
        date: String(c.date || c.createdAt || ''),
        timestampMs: parseTimelineTimestampMs(c.date || c.createdAt),
        text: rawText,
        author: String(c.author || (isCallCenter ? 'Call Center' : 'Staff')),
        source: isCallCenter ? 'call_center' : 'note',
        callType: c.callType || (prefixMatch?.[1]?.trim() || undefined),
        status: c.status || undefined,
        service: c.service || undefined,
        comeFrom: c.comeFrom || undefined,
      });
    }
  }

  // 2. Call Center Log records (callCenterLog collection)
  if (Array.isArray(input.callCenterLogs)) {
    for (let i = 0; i < input.callCenterLogs.length; i++) {
      const l = input.callCenterLogs[i];
      if (!l) continue;
      const text = String(l.comment || l.notes || '');
      if (!text.trim()) continue;
      const dateStr = String(l.createdAt || l.date || '');
      upsertEntry({
        id: l.id || `ccl-${i}`,
        date: dateStr,
        timestampMs: parseTimelineTimestampMs(dateStr),
        text,
        author: String(l.createdByName || l.createdBy || 'Call Center'),
        source: 'call_center',
        callType: l.callType || undefined,
        service: l.service || undefined,
        comeFrom: l.source || undefined,
      });
    }
  }

  // 3. Subcollection interactions
  if (Array.isArray(input.interactions)) {
    for (let i = 0; i < input.interactions.length; i++) {
      const ia = input.interactions[i];
      if (!ia) continue;
      const rawNotes = String(ia.notes || '');
      if (!rawNotes.trim()) continue;
      const trailingAuthor = rawNotes.match(/\(([^)]+)\s+by\s+([^)]+)\)\s*$/i);
      const isCall = String(ia.type || '').toLowerCase() === 'call' || Boolean(ia.callType) || Boolean(trailingAuthor);
      upsertEntry({
        id: ia.id || `ia-${i}`,
        date: String(ia.date || ''),
        timestampMs: parseTimelineTimestampMs(ia.date),
        text: rawNotes,
        author: String(ia.author || trailingAuthor?.[2]?.trim() || 'Call Center'),
        source: isCall ? 'call_center' : 'note',
        callType: ia.callType || trailingAuthor?.[1]?.trim() || undefined,
        status: ia.outcome || undefined,
      });
    }
  }

  // 4. Inline client.comments
  if (Array.isArray(input.inlineComments)) {
    for (let i = 0; i < input.inlineComments.length; i++) {
      const c = input.inlineComments[i];
      if (!c) continue;
      upsertEntry({
        id: c.id || `inline-c-${i}`,
        date: String(c.date || ''),
        timestampMs: parseTimelineTimestampMs(c.date),
        text: String(c.text || ''),
        author: String(c.author || 'Staff'),
        source: String(c.text || '').toLowerCase().includes('[call center') ? 'call_center' : 'note',
      });
    }
  }

  // 5. Fallback client.lastCall
  if (input.lastCall?.text) {
    upsertEntry({
      id: 'last-call-fallback',
      date: String(input.lastCall.date || ''),
      timestampMs: parseTimelineTimestampMs(input.lastCall.date),
      text: String(input.lastCall.text),
      author: String(input.lastCall.author || 'Call Center'),
      source: 'call_center',
      callType: input.lastCall.type || undefined,
      status: input.lastCall.outcome || undefined,
    });
  }

  // 6. Legacy notes string (`Call Center (N): [...]` + non-freeze history lines like Barcode changed)
  const legacyStr = String(input.legacyNotes || '').trim();
  if (legacyStr) {
    const ccMatch = legacyStr.match(/Call Center\s*\(\d+\):\s*([\s\S]*?)(?:\n\n|$)/i);
    if (ccMatch && ccMatch[1]) {
      const parts = ccMatch[1].split('|').map((s) => s.trim()).filter(Boolean);
      parts.forEach((part, idx) => {
        const m = part.match(/^\[([^\]]+)\]\s*(.*?)(?:\(([^)]+)\))?$/);
        if (m) {
          upsertEntry({
            id: `legacy-cc-${idx}`,
            date: m[1]!.trim(),
            timestampMs: parseTimelineTimestampMs(m[1]!.trim()),
            text: m[2]!.trim(),
            author: m[3]?.trim() || 'Call Center',
            source: 'call_center',
          });
        } else {
          upsertEntry({
            id: `legacy-cc-${idx}`,
            date: '',
            timestampMs: 0,
            text: part,
            author: 'Call Center',
            source: 'call_center',
          });
        }
      });
    }

    const otherLines = legacyStr
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^Call Center\s*\(/i.test(l) && !/^Freezes\s*\(/i.test(l));
    otherLines.forEach((line, idx) => {
      const dateMatch = line.match(/on\s+(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}:\d{2})?|\d{2}-\d{2}-\d{4}(?:\s+\d{2}:\d{2}:\d{2})?)/i);
      const byMatch = line.match(/\bby\s+([A-Za-z0-9\s._-]+)$/i);
      upsertEntry({
        id: `legacy-sys-${idx}`,
        date: dateMatch ? dateMatch[1]! : '',
        timestampMs: parseTimelineTimestampMs(dateMatch ? dateMatch[1]! : ''),
        text: line,
        author: byMatch ? byMatch[1]!.trim() : 'RedGITS History',
        source: 'system',
      });
    });
  }

  return Array.from(deduped.values()).sort((a, b) => b.timestampMs - a.timestampMs);
}
