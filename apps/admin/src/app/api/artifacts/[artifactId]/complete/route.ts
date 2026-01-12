import { NextRequest } from 'next/server';
import { forwardJson } from '@/lib/bff';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, context: { params: { artifactId: string } }) {
  const body = await request.json();
  return forwardJson({
    method: 'POST',
    path: `/artifacts/${context.params.artifactId}/complete`,
    body,
  });
}
