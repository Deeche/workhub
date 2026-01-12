import { NextResponse } from 'next/server';

const API_BASE = process.env.WORKHUB_API_BASE_URL || 'http://localhost:3000';
const API_KEY = process.env.WORKHUB_API_KEY || '';

function buildUrl(path: string, query?: URLSearchParams): string {
  const url = new URL(path, API_BASE);
  if (query) {
    url.search = query.toString();
  }
  return url.toString();
}

export async function forwardJson(params: {
  method: string;
  path: string;
  query?: URLSearchParams;
  body?: unknown;
}): Promise<Response> {
  if (!API_KEY) {
    return NextResponse.json(
      { error: { code: 'INTERNAL', message: 'WORKHUB_API_KEY is required' } },
      { status: 500 },
    );
  }
  const url = buildUrl(params.path, params.query);

  const response = await fetch(url, {
    method: params.method,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': API_KEY,
    },
    body: params.body === undefined ? undefined : JSON.stringify(params.body),
    cache: 'no-store',
  });

  const text = await response.text();
  const contentType = response.headers.get('content-type') || 'application/json';
  return new NextResponse(text, {
    status: response.status,
    headers: {
      'content-type': contentType,
    },
  });
}
