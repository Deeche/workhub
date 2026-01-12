import { NextRequest } from 'next/server';
import { forwardJson } from '@/lib/bff';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, context: { params: { artifactId: string } }) {
  return forwardJson({
    method: 'GET',
    path: `/artifacts/${context.params.artifactId}/download`,
  });
}
