import { BucketAlreadyOwnedByYou, CreateBucketCommand, HeadBucketCommand, NotFound, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

import { loadEnv } from '../config/env';
import { logger } from '../utils/logger';

import type { Readable } from 'node:stream';

let s3Client: S3Client | undefined;

export function getS3Client(): S3Client {
  if (!s3Client) {
    const { storageEndpoint, storageRegion, storageAccessKey, storageSecretKey } = loadEnv();
    s3Client = new S3Client({
      endpoint: storageEndpoint,
      region: storageRegion,
      credentials: { accessKeyId: storageAccessKey, secretAccessKey: storageSecretKey },
      forcePathStyle: true, // Required by MinIO and its successors
    });
  }
  return s3Client;
}

export async function ensureBucket(bucket: string): Promise<void> {
  const client = getS3Client();
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    return;
  } catch (error) {
    if (!(error instanceof NotFound)) throw error;
  }
  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    logger.info({ bucket }, '[storage] Bucket created');
  } catch (error) {
    // Another process that started at the same time was faster.
    if (!(error instanceof BucketAlreadyOwnedByYou)) throw error;
  }
}

export async function putObject(bucket: string, key: string, body: Buffer, contentType: string): Promise<void> {
  await getS3Client().send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
}

/** For content of unknown length, sent in parts while it is still being written. */
export async function putObjectStream(bucket: string, key: string, stream: Readable, contentType: string): Promise<void> {
  await new Upload({ client: getS3Client(), params: { Bucket: bucket, Key: key, Body: stream, ContentType: contentType } }).done();
}
