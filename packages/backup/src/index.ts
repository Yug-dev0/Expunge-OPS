import {createHash, randomUUID, randomBytes, createCipheriv, createDecipheriv} from 'node:crypto';
export type BackupResource={resource:string,kind:'database'|'object',records:number,checksum:string};export type BackupManifest={backupId:string,requestId:string,customerId:string,planHash:string,createdAt:string,resources:BackupResource[],files:['manifest.json','database.json','object-manifest.json','metadata.json','plan.json'],checksum:string,verified:boolean};
const digest=(input:{backupId:string;requestId:string;customerId:string;planHash:string;resources:BackupResource[]})=>createHash('sha256').update(JSON.stringify(input)).digest('hex');
export function createBackupManifest(input:{requestId:string;customerId:string;planHash:string;resources:BackupResource[]}):BackupManifest{const backupId=randomUUID();return {backupId,requestId:input.requestId,customerId:input.customerId,planHash:input.planHash,createdAt:new Date().toISOString(),resources:input.resources,files:['manifest.json','database.json','object-manifest.json','metadata.json','plan.json'],checksum:digest({backupId,requestId:input.requestId,customerId:input.customerId,planHash:input.planHash,resources:input.resources}),verified:false};}
export function verifyBackupManifest(manifest:BackupManifest,expected:{requestId:string;customerId:string;planHash:string}){if(manifest.requestId!==expected.requestId||manifest.customerId!==expected.customerId||manifest.planHash!==expected.planHash)return {verified:false,reason:'Backup identity or plan hash does not match request'};if(!manifest.resources.length)return {verified:false,reason:'Backup contains no resources'};if(manifest.files.length!==5)return {verified:false,reason:'Backup manifest is incomplete'};if(digest({backupId:manifest.backupId,requestId:manifest.requestId,customerId:manifest.customerId,planHash:manifest.planHash,resources:manifest.resources})!==manifest.checksum)return {verified:false,reason:'Backup checksum mismatch'};return {verified:true,reason:'Backup manifest, resources, files, and checksum verified'};}
// --- Streaming Payload Chunking & Multi-Part Backup Manifests ---
export type BackupChunk = {
  partNumber: number;
  totalParts: number;
  byteLength: number;
  checksum: string;
  dataBase64?: string;
};

export type MultiPartBackupManifest = BackupManifest & {
  chunked: boolean;
  chunks: BackupChunk[];
  totalBytes: number;
};

export function chunkPayload(payload: string | Buffer, chunkSize = 64 * 1024): BackupChunk[] {
  const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
  if (buf.length === 0) {
    return [
      {
        partNumber: 1,
        totalParts: 1,
        byteLength: 0,
        checksum: createHash('sha256').update('').digest('hex'),
        dataBase64: '',
      },
    ];
  }

  const chunks: BackupChunk[] = [];
  const totalParts = Math.ceil(buf.length / chunkSize);

  for (let i = 0; i < totalParts; i++) {
    const start = i * chunkSize;
    const end = Math.min(start + chunkSize, buf.length);
    const slice = buf.subarray(start, end);
    const checksum = createHash('sha256').update(slice).digest('hex');

    chunks.push({
      partNumber: i + 1,
      totalParts,
      byteLength: slice.length,
      checksum,
      dataBase64: slice.toString('base64'),
    });
  }

  return chunks;
}

export function reassembleChunks(chunks: BackupChunk[]): Buffer {
  const sorted = [...chunks].sort((a, b) => a.partNumber - b.partNumber);
  const buffers: Buffer[] = [];

  for (const c of sorted) {
    const buf = Buffer.from(c.dataBase64 || '', 'base64');
    const digest = createHash('sha256').update(buf).digest('hex');
    if (digest !== c.checksum) {
      throw new Error(`Checksum mismatch for chunk part ${c.partNumber}: expected ${c.checksum}, got ${digest}`);
    }
    buffers.push(buf);
  }

  return Buffer.concat(buffers);
}

// --- AES-256-GCM Envelope Encryption for Backup Archives ---
export type EncryptedBackupPayload = {
  ciphertextBase64: string;
  ivBase64: string;
  authTagBase64: string;
  algorithm: 'aes-256-gcm';
  keyFingerprint: string;
};

export function encryptBackupPayload(data: string | Buffer, key: Buffer): EncryptedBackupPayload {
  if (key.length !== 32) {
    throw new Error(`AES-256-GCM requires a 32-byte key, received ${key.length} bytes`);
  }
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);

  const encrypted = Buffer.concat([cipher.update(buf), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const keyFingerprint = createHash('sha256').update(key).digest('hex').substring(0, 16);

  return {
    ciphertextBase64: encrypted.toString('base64'),
    ivBase64: iv.toString('base64'),
    authTagBase64: authTag.toString('base64'),
    algorithm: 'aes-256-gcm',
    keyFingerprint,
  };
}

export function decryptBackupPayload(payload: EncryptedBackupPayload, key: Buffer): Buffer {
  if (key.length !== 32) {
    throw new Error(`AES-256-GCM requires a 32-byte key, received ${key.length} bytes`);
  }
  const currentFingerprint = createHash('sha256').update(key).digest('hex').substring(0, 16);
  if (payload.keyFingerprint !== currentFingerprint) {
    throw new Error(`Key fingerprint mismatch: archive was encrypted with key '${payload.keyFingerprint}', got '${currentFingerprint}'`);
  }

  const iv = Buffer.from(payload.ivBase64, 'base64');
  const authTag = Buffer.from(payload.authTagBase64, 'base64');
  const ciphertext = Buffer.from(payload.ciphertextBase64, 'base64');

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

// --- Point-in-Time Snapshot Diffing & Delta Calculation ---
export type ResourceModification = {
  resource: string;
  kind: 'database' | 'object';
  baselineCount: number;
  targetCount: number;
  baselineChecksum: string;
  targetChecksum: string;
};

export type BackupDelta = {
  customerId: string;
  baselineBackupId: string;
  targetBackupId: string;
  added: BackupResource[];
  removed: BackupResource[];
  modified: ResourceModification[];
  unchanged: string[];
};

export function diffBackupManifests(baseline: BackupManifest, target: BackupManifest): BackupDelta {
  const baseMap = new Map(baseline.resources.map(r => [r.resource, r]));
  const targetMap = new Map(target.resources.map(r => [r.resource, r]));

  const added: BackupResource[] = [];
  const removed: BackupResource[] = [];
  const modified: ResourceModification[] = [];
  const unchanged: string[] = [];

  for (const [resName, targetRes] of targetMap.entries()) {
    if (!baseMap.has(resName)) {
      added.push(targetRes);
    } else {
      const baseRes = baseMap.get(resName)!;
      if (baseRes.checksum !== targetRes.checksum || baseRes.records !== targetRes.records) {
        modified.push({
          resource: resName,
          kind: targetRes.kind,
          baselineCount: baseRes.records,
          targetCount: targetRes.records,
          baselineChecksum: baseRes.checksum,
          targetChecksum: targetRes.checksum,
        });
      } else {
        unchanged.push(resName);
      }
    }
  }

  for (const [resName, baseRes] of baseMap.entries()) {
    if (!targetMap.has(resName)) {
      removed.push(baseRes);
    }
  }

  return {
    customerId: target.customerId,
    baselineBackupId: baseline.backupId,
    targetBackupId: target.backupId,
    added,
    removed,
    modified,
    unchanged,
  };
}

// --- Automated Backup Integrity Re-Verification ---
export type IntegrityCheckResult = {
  verified: boolean;
  failedResources: Array<{ resource: string; expectedChecksum: string; actualChecksum: string }>;
  passedResources: string[];
  manifestIntact: boolean;
  details: string;
};

export function verifyBackupPayloadIntegrity(
  manifest: BackupManifest,
  actualPayloads: Record<string, string | Buffer>
): IntegrityCheckResult {
  const failed: Array<{ resource: string; expectedChecksum: string; actualChecksum: string }> = [];
  const passed: string[] = [];

  for (const res of manifest.resources) {
    const payload = actualPayloads[res.resource];
    if (payload === undefined) {
      failed.push({ resource: res.resource, expectedChecksum: res.checksum, actualChecksum: 'MISSING' });
      continue;
    }
    const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
    const computed = createHash('sha256').update(buf).digest('hex');
    if (computed === res.checksum) {
      passed.push(res.resource);
    } else {
      failed.push({ resource: res.resource, expectedChecksum: res.checksum, actualChecksum: computed });
    }
  }

  const manifestIntact = manifest.resources.length > 0 && failed.length === 0;
  const details = manifestIntact
    ? `All ${passed.length} backup resource checksums verified matching cryptographic manifest.`
    : `Integrity check failed: ${failed.length} resources corrupted or missing (${failed.map(f => f.resource).join(', ')})`;

  return {
    verified: manifestIntact,
    failedResources: failed,
    passedResources: passed,
    manifestIntact,
    details,
  };
}

// --- Cryptographic Shredding (Crypto-Shred) Engine ---
export type ShreddedKeyRecord = {
  backupId: string;
  shredded: boolean;
  shreddedAt?: string;
  reason?: string;
  createdAt: string;
  expiresAt: string;
};

export class CryptoShredder {
  private keySlots: Map<string, Buffer> = new Map();
  private records: Map<string, ShreddedKeyRecord> = new Map();

  storeKey(backupId: string, key: Buffer, ttlMinutes = 60 * 24 * 30): void {
    const now = new Date();
    const expires = new Date(now.getTime() + ttlMinutes * 60 * 1000);
    this.keySlots.set(backupId, Buffer.from(key));
    this.records.set(backupId, {
      backupId,
      shredded: false,
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
    });
  }

  getKey(backupId: string): Buffer | undefined {
    const record = this.records.get(backupId);
    if (!record || record.shredded) return undefined;
    if (new Date() > new Date(record.expiresAt)) {
      this.cryptoShred(backupId, 'TTL expired - automated statutory shred');
      return undefined;
    }
    return this.keySlots.get(backupId);
  }

  cryptoShred(backupId: string, reason: string): { shredded: boolean; shreddedAt: string; reason: string } {
    const key = this.keySlots.get(backupId);
    if (key) {
      // Overwrite key memory with zeros before deletion
      key.fill(0);
      this.keySlots.delete(backupId);
    }
    const record = this.records.get(backupId) || {
      backupId,
      shredded: false,
      createdAt: new Date().toISOString(),
      expiresAt: new Date().toISOString(),
    };
    record.shredded = true;
    record.shreddedAt = new Date().toISOString();
    record.reason = reason;
    this.records.set(backupId, record);

    return {
      shredded: true,
      shreddedAt: record.shreddedAt,
      reason,
    };
  }

  isShredded(backupId: string): boolean {
    return this.records.get(backupId)?.shredded ?? true;
  }
}

export const globalCryptoShredder = new CryptoShredder();

export interface BackupStore {




  save(manifest: BackupManifest): Promise<void>;
  load(backupId: string): Promise<BackupManifest | undefined>;
  verify(backupId: string, expected: { requestId: string; customerId: string; planHash: string }): Promise<{ verified: boolean; reason: string }>;
}

export class InMemoryBackupStore implements BackupStore {private readonly manifests=new Map<string,BackupManifest>();async save(manifest:BackupManifest){this.manifests.set(manifest.backupId,structuredClone(manifest));}async load(backupId:string){const manifest=this.manifests.get(backupId);return manifest?structuredClone(manifest):undefined;}async verify(backupId:string,expected:{requestId:string;customerId:string;planHash:string}){const manifest=await this.load(backupId);return manifest?verifyBackupManifest(manifest,expected):{verified:false,reason:'Backup manifest not found'};}}
