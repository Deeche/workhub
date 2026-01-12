const JST = 'Asia/Tokyo';

export function formatJst(value?: string): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const formatter = new Intl.DateTimeFormat('ja-JP', {
    timeZone: JST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  return formatter.format(date).replace('/', '-').replace('/', '-');
}

export function toInputDateTime(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: JST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return formatter.format(date).replace(' ', 'T');
}

export function toJstIso(value: string): string {
  if (!value) return '';
  const normalized = value.replace('T', ' ');
  const match = /^(\d{4})-(\d{2})-(\d{2})\s(\d{2}):(\d{2})$/.exec(normalized);
  if (!match) return '';
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00+09:00`;
}

export function isOverdue(status: string, dueAt?: string): boolean {
  if (!dueAt) return false;
  if (!['TRIAGED', 'IN_PROGRESS', 'WAITING'].includes(status)) return false;
  const now = new Date();
  const due = new Date(dueAt);
  return due.getTime() < now.getTime();
}

export function generateManualIds(): { externalId: string; conversationKey: string } {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: JST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const stamp = formatter.format(now).replace(/[-:\s]/g, '');
  const uuid = crypto.randomUUID();
  return {
    externalId: `manual:${stamp}:${uuid}`,
    conversationKey: `manual:${uuid}`,
  };
}

export function currentJstInput(): string {
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: JST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return formatter.format(new Date()).replace('T', ' ');
}
