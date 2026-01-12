import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

interface StorageConfig {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

let cachedClient: S3Client | null = null;
let cachedConfig: StorageConfig | null = null;

function readStorageConfig(): StorageConfig {
  const bucket = process.env.STORAGE_BUCKET;
  if (!bucket) {
    throw new Error('STORAGE_BUCKET is required');
  }
  const region = process.env.AWS_REGION || 'ap-northeast-1';
  const endpoint = process.env.STORAGE_ENDPOINT;
  const accessKeyId = process.env.STORAGE_ACCESS_KEY || process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.STORAGE_SECRET_KEY || process.env.AWS_SECRET_ACCESS_KEY;

  return {
    bucket,
    region,
    endpoint: endpoint || undefined,
    accessKeyId: accessKeyId || undefined,
    secretAccessKey: secretAccessKey || undefined,
  };
}

function getClient(): { client: S3Client; config: StorageConfig } {
  if (!cachedConfig) {
    cachedConfig = readStorageConfig();
  }
  if (!cachedClient) {
    const credentials =
      cachedConfig.accessKeyId && cachedConfig.secretAccessKey
        ? {
            accessKeyId: cachedConfig.accessKeyId,
            secretAccessKey: cachedConfig.secretAccessKey,
          }
        : undefined;
    cachedClient = new S3Client({
      region: cachedConfig.region,
      endpoint: cachedConfig.endpoint,
      forcePathStyle: Boolean(cachedConfig.endpoint),
      credentials,
    });
  }
  return { client: cachedClient, config: cachedConfig };
}

export async function presignUpload(params: {
  key: string;
  contentType: string;
  expiresInSeconds?: number;
}): Promise<string> {
  const { client, config } = getClient();
  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: params.key,
    ContentType: params.contentType,
  });
  return getSignedUrl(client, command, { expiresIn: params.expiresInSeconds ?? 900 });
}

export async function presignDownload(params: { key: string; expiresInSeconds?: number }): Promise<string> {
  const { client, config } = getClient();
  const command = new GetObjectCommand({
    Bucket: config.bucket,
    Key: params.key,
  });
  return getSignedUrl(client, command, { expiresIn: params.expiresInSeconds ?? 900 });
}

export async function deleteStorageObject(key: string): Promise<void> {
  const { client, config } = getClient();
  const command = new DeleteObjectCommand({ Bucket: config.bucket, Key: key });
  await client.send(command);
}
