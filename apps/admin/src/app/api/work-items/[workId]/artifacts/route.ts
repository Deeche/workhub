import { NextRequest } from 'next/server';
import { forwardJson } from '@/lib/bff';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, context: { params: { workId: string } }) {
  return forwardJson({
    method: 'GET',
    path: `/work-items/${context.params.workId}/artifacts`,
  });
}

export async function POST(request: NextRequest, context: { params: { workId: string } }) {
  const body = await request.json();
  return forwardJson({
    method: 'POST',
    path: `/work-items/${context.params.workId}/artifacts`,
    body,
  });
}
