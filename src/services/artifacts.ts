import crypto from 'node:crypto';
import { pool } from '../db/pool.js';
import { presignDownload, presignUpload } from './storage.js';

const ALLOWED_CONTENT_TYPES = new Set(['application/pdf', 'text/plain', 'text/csv']);

export type ArtifactStatus = 'UPLOADING' | 'READY' | 'FAILED';

export interface ArtifactRecord {
  artifact_id: string;
  created_at: Date;
  source: string;
  external_id: string;
  storage_key: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  status: ArtifactStatus;
  error_message: string;
}

export function isSupportedContentType(value: string): boolean {
  if (ALLOWED_CONTENT_TYPES.has(value)) return true;
  return value.startsWith('image/');
}

export function normalizeFilename(value: string): string {
  const base = value.replace(/[\x00-\x1f\x7f]/g, '').replace(/\//g, '').trim();
  const trimmed = base === '' ? 'file.bin' : base;
  return trimmed.length > 120 ? trimmed.slice(0, 120) : trimmed;
}

export async function createPresignedArtifact(input: {
  source: string;
  contentType: string;
  filename: string;
}): Promise<{ artifact_id: string; storage_key: string; upload_url: string }> {
  const artifactId = crypto.randomUUID();
  const filename = normalizeFilename(input.filename);
  const storageKey = `artifacts/${artifactId}/${filename}`;

  await pool.query(
    `insert into artifacts (artifact_id, source, storage_key, content_type)
     values ($1, $2, $3, $4)`,
    [artifactId, input.source, storageKey, input.contentType],
  );

  const uploadUrl = await presignUpload({
    key: storageKey,
    contentType: input.contentType,
  });

  return { artifact_id: artifactId, storage_key: storageKey, upload_url: uploadUrl };
}

export async function getArtifactById(artifactId: string): Promise<ArtifactRecord | null> {
  const result = await pool.query('select * from artifacts where artifact_id = $1', [artifactId]);
  return result.rows[0] ?? null;
}

export async function completeArtifact(input: {
  artifactId: string;
  sizeBytes: number;
  sha256: string;
}): Promise<ArtifactRecord | null> {
  const existing = await getArtifactById(input.artifactId);
  if (!existing) return null;
  if (existing.status === 'READY') return existing;
  if (existing.status === 'FAILED') {
    const error = new Error('artifact failed');
    (error as Error & { status?: number }).status = 409;
    throw error;
  }

  const result = await pool.query(
    `update artifacts
     set status = 'READY', size_bytes = $1, sha256 = $2, error_message = ''
     where artifact_id = $3
     returning *`,
    [input.sizeBytes, input.sha256, input.artifactId],
  );
  return result.rows[0] ?? null;
}

export async function createDownloadUrl(artifact: ArtifactRecord): Promise<string> {
  return presignDownload({ key: artifact.storage_key });
}
