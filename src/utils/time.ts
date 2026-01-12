const JST = 'Asia/Tokyo';

export function getJstParts(date: Date = new Date()): {
  date: string;
  timeMinutes: number;
  weekday: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: JST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  });

  const parts = formatter.formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = Number(get('hour'));
  const minute = Number(get('minute'));
  const weekday = get('weekday');

  return {
    date: `${year}-${month}-${day}`,
    timeMinutes: hour * 60 + minute,
    weekday,
  };
}

export function formatJst(date: Date): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: JST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour');
  const minute = get('minute');
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

export function parseBusinessHours(value: string): { startMinutes: number; endMinutes: number } | null {
  const match = /^([0-9]{2}):([0-9]{2})-([0-9]{2}):([0-9]{2})$/.exec(value);
  if (!match) return null;
  const start = Number(match[1]) * 60 + Number(match[2]);
  const end = Number(match[3]) * 60 + Number(match[4]);
  return { startMinutes: start, endMinutes: end };
}

export function isWithinBusinessHours(currentMinutes: number, businessHours: string): boolean {
  const parsed = parseBusinessHours(businessHours);
  if (!parsed) return false;
  return currentMinutes >= parsed.startMinutes && currentMinutes <= parsed.endMinutes;
}
