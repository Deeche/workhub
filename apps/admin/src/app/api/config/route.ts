import { NextRequest } from 'next/server';
import { forwardJson } from '@/lib/bff';

export const dynamic = 'force-dynamic';

export async function GET() {
  return forwardJson({
    method: 'GET',
    path: '/config',
  });
}

export async function PUT(request: NextRequest) {
  const body = await request.json();
  return forwardJson({
    method: 'PUT',
    path: '/config',
    body,
  });
}
