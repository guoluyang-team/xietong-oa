import "dotenv/config";
import OSS from "ali-oss";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
} from "@aws-sdk/client-s3";
import type { Readable } from "node:stream";
export const storageDriver = process.env.STORAGE_DRIVER || "oss";
const bucket = process.env.S3_BUCKET || "projectflow";
let oss: OSS | undefined;
let s3: S3Client | undefined;
function ossClient() {
  if (
    !process.env.OSS_BUCKET ||
    !process.env.OSS_ACCESS_KEY_ID ||
    !process.env.OSS_ACCESS_KEY_SECRET
  )
    throw new Error("请配置 OSS Bucket 和服务端访问凭据");
  return (oss ||= new OSS({
    region: process.env.OSS_REGION,
    bucket: process.env.OSS_BUCKET,
    accessKeyId: process.env.OSS_ACCESS_KEY_ID,
    accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET,
    secure: true,
  }));
}
function s3Client() {
  return (s3 ||= new S3Client({
    region: "us-east-1",
    endpoint: process.env.S3_ENDPOINT,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY || "S3RVER",
      secretAccessKey: process.env.S3_SECRET_KEY || "S3RVER",
    },
  }));
}
export async function initStorage() {
  if (storageDriver === "oss") {
    ossClient();
    return;
  }
  if (storageDriver !== "s3" || process.env.NODE_ENV === "production")
    throw new Error("生产环境必须使用 OSS；本地开发才允许 s3 适配器");
  try {
    await s3Client().send(new HeadBucketCommand({ Bucket: bucket }));
  } catch {
    await s3Client().send(new CreateBucketCommand({ Bucket: bucket }));
  }
}
export async function putObject(key: string, body: Buffer, type: string) {
  if (storageDriver === "oss")
    await ossClient().put(key, body, { headers: { "Content-Type": type } });
  else
    await s3Client().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: type,
      }),
    );
}
export async function getObject(key: string): Promise<Readable> {
  if (storageDriver === "oss")
    return (await ossClient().getStream(key)).stream as Readable;
  const result = await s3Client().send(
    new GetObjectCommand({ Bucket: bucket, Key: key }),
  );
  return result.Body as Readable;
}
export async function deleteObject(key: string) {
  if (storageDriver === "oss") await ossClient().delete(key);
  else
    await s3Client().send(
      new DeleteObjectCommand({ Bucket: bucket, Key: key }),
    );
}
