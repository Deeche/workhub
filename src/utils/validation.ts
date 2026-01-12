const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_REGEX.test(value);
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function truncate(value: string, max: number): { value: string; truncated: boolean } {
  if (value.length <= max) {
    return { value, truncated: false };
  }
  return { value: value.slice(0, max), truncated: true };
}
