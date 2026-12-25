import { DeleteObjectCommand, GetObjectCommand, ListBucketsCommand, NoSuchKey } from '@aws-sdk/client-s3';

import { ensureBucket, getS3Client, putObject, putObjectStream } from '../db/minio';
import { logger } from '../utils/logger';

import type { Readable } from 'node:stream';

const UPLOADS_BUCKET = process.env.STORAGE_BUCKET ?? 'uploads';
const REPORTS_BUCKET = process.env.STORAGE_REPORTS_BUCKET ?? 'reports';

export async function initStorage(): Promise<void> {
  await ensureBucket(UPLOADS_BUCKET);
  await ensureBucket(REPORTS_BUCKET);
  logger.info('[storage] Buckets initialized');
}

async function openObject(bucket: string, key: string): Promise<{ stream: Readable; size: number } | null> {
  try {
    const object = await getS3Client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return { stream: object.Body as Readable, size: object.ContentLength ?? 0 };
  } catch (error) {
    if (error instanceof NoSuchKey) return null;
    throw error;
  }
}

export const storeUploadObject = (key: string, content: Buffer, contentType: string) => putObject(UPLOADS_BUCKET, key, content, contentType);

/** The original file of an upload; null when it is not there. */
export async function readUploadObject(key: string): Promise<Buffer | null> {
  const object = await openObject(UPLOADS_BUCKET, key);
  if (!object) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export const storeReportObject = (key: string, stream: Readable, contentType: string) => putObjectStream(REPORTS_BUCKET, key, stream, contentType);
/** Null when it is not there. */
export const openReportObject = (key: string) => openObject(REPORTS_BUCKET, key);

export async function deleteUploadObject(key: string): Promise<void> {
  await getS3Client().send(new DeleteObjectCommand({ Bucket: UPLOADS_BUCKET, Key: key }));
}

export async function deleteReportObject(key: string): Promise<void> {
  await getS3Client().send(new DeleteObjectCommand({ Bucket: REPORTS_BUCKET, Key: key }));
}

export async function checkStorageHealth(): Promise<boolean> {
  try {
    await getS3Client().send(new ListBucketsCommand({}));
    return true;
  } catch (error) {
    logger.error({ err: error }, '[storage] Health check failed');
    return false;
  }
}
