import 'dotenv/config';

const REQUIRED_VARS = ['DATABASE_URL', 'API_KEY'] as const;

function requireEnv(name: typeof REQUIRED_VARS[number]): string {
  const value = process.env[name];
  if (!value) {
    if (name === 'API_KEY' && process.env.NODE_ENV === 'test') {
      return 'test-key';
    }
    throw new Error(`${name} is required`);
  }
  return value;
}

const portRaw = process.env.PORT ?? '3000';
const port = Number.parseInt(portRaw, 10);
if (Number.isNaN(port)) {
  throw new Error(`PORT must be a number, got: ${portRaw}`);
}

export const env = {
  port,
  apiKey: requireEnv('API_KEY'),
  databaseUrl: requireEnv('DATABASE_URL'),
};
