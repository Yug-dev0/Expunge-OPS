import {createHash,randomUUID} from 'node:crypto';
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

export interface BackupStore {
  save(manifest: BackupManifest): Promise<void>;
  load(backupId: string): Promise<BackupManifest | undefined>;
  verify(backupId: string, expected: { requestId: string; customerId: string; planHash: string }): Promise<{ verified: boolean; reason: string }>;
}

export class InMemoryBackupStore implements BackupStore {private readonly manifests=new Map<string,BackupManifest>();async save(manifest:BackupManifest){this.manifests.set(manifest.backupId,structuredClone(manifest));}async load(backupId:string){const manifest=this.manifests.get(backupId);return manifest?structuredClone(manifest):undefined;}async verify(backupId:string,expected:{requestId:string;customerId:string;planHash:string}){const manifest=await this.load(backupId);return manifest?verifyBackupManifest(manifest,expected):{verified:false,reason:'Backup manifest not found'};}}
