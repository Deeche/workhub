import { NextRequest } from 'next/server';
import { forwardJson } from '@/lib/bff';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return forwardJson({
    method: 'GET',
    path: '/ops-log',
    query: request.nextUrl.searchParams,
  });
}
