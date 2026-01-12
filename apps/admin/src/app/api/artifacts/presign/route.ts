import { NextRequest } from 'next/server';
import { forwardJson } from '@/lib/bff';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const body = await request.json();
  return forwardJson({
    method: 'POST',
    path: '/artifacts/presign',
    body,
  });
}
