import { NextRequest } from 'next/server';
import { forwardJson } from '@/lib/bff';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, context: { params: { workId: string } }) {
  return forwardJson({
    method: 'GET',
    path: `/work-items/${context.params.workId}`,
  });
}

export async function PATCH(request: NextRequest, context: { params: { workId: string } }) {
  const body = await request.json();
  return forwardJson({
    method: 'PATCH',
    path: `/work-items/${context.params.workId}`,
    body,
  });
}
