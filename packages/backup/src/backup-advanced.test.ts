import { describe, it, expect } from 'vitest';
import { randomBytes, createHash } from 'node:crypto';
import {
  chunkPayload,
  reassembleChunks,
  encryptBackupPayload,
  decryptBackupPayload,
  diffBackupManifests,
  verifyBackupPayloadIntegrity,
  CryptoShredder,
  createBackupManifest,
} from './index.js';

describe('Advanced Backup, Encryption & Crypto-Shredding', () => {
  describe('Payload Chunking & Reassembly', () => {
    it('chunks large payloads and reassembles them bit-for-bit', () => {
      const data = Buffer.from('Expunge-OPS Secure Backup Payload '.repeat(1000));
      const chunks = chunkPayload(data, 1024);
      expect(chunks.length).toBeGreaterThan(1);

      const reassembled = reassembleChunks(chunks);
      expect(reassembled.equals(data)).toBe(true);
    });

    it('detects tampered chunk payloads during reassembly', () => {
      const data = 'Sensitive customer data stream';
      const chunks = chunkPayload(data, 10);
      chunks[0].dataBase64 = Buffer.from('TAMPERED').toString('base64');
      expect(() => reassembleChunks(chunks)).toThrow(/Checksum mismatch/);
    });
  });

  describe('AES-256-GCM Envelope Encryption', () => {
    it('encrypts and decrypts backup archives with authenticated tag', () => {
      const key = randomBytes(32);
      const plaintext = JSON.stringify({ customerId: 'CUST-1042', secret: 'tax_id_999888' });

      const encrypted = encryptBackupPayload(plaintext, key);
      expect(encrypted.algorithm).toBe('aes-256-gcm');
      expect(encrypted.ciphertextBase64).not.toBe(plaintext);

      const decrypted = decryptBackupPayload(encrypted, key);
      expect(decrypted.toString('utf8')).toBe(plaintext);
    });

    it('rejects decryption when authentication tag or key is wrong', () => {
      const keyA = randomBytes(32);
      const keyB = randomBytes(32);
      const encrypted = encryptBackupPayload('sensitive info', keyA);

      expect(() => decryptBackupPayload(encrypted, keyB)).toThrow(/Key fingerprint mismatch/);
    });
  });

  describe('Point-in-Time Snapshot Diffing', () => {
    it('computes deltas between two backup versions', () => {
      const base = createBackupManifest({
        requestId: 'req-1',
        customerId: 'CUST-1042',
        planHash: 'hashA',
        resources: [
          { resource: 'customers', kind: 'database', records: 1, checksum: 'sum1' },
          { resource: 'orders', kind: 'database', records: 5, checksum: 'sum2' },
        ],
      });

      const updated = createBackupManifest({
        requestId: 'req-2',
        customerId: 'CUST-1042',
        planHash: 'hashB',
        resources: [
          { resource: 'customers', kind: 'database', records: 1, checksum: 'sum1' }, // unchanged
          { resource: 'orders', kind: 'database', records: 6, checksum: 'sum2_updated' }, // modified
          { resource: 'uploads', kind: 'object', records: 2, checksum: 'sum3' }, // added
        ],
      });

      const delta = diffBackupManifests(base, updated);
      expect(delta.unchanged).toContain('customers');
      expect(delta.modified.some(m => m.resource === 'orders')).toBe(true);
      expect(delta.added.some(a => a.resource === 'uploads')).toBe(true);
    });
  });

  describe('Payload Integrity Re-Verification', () => {
    it('validates actual payloads against manifest digests', () => {
      const payloadUsers = 'id,name\n1,Alice';
      const checksumUsers = createHash('sha256').update(payloadUsers).digest('hex');

      const manifest = createBackupManifest({
        requestId: 'req-1',
        customerId: 'CUST-1042',
        planHash: 'hashA',
        resources: [{ resource: 'users', kind: 'database', records: 1, checksum: checksumUsers }],
      });

      const result = verifyBackupPayloadIntegrity(manifest, { users: payloadUsers });
      expect(result.verified).toBe(true);
      expect(result.passedResources).toContain('users');
    });
  });

  describe('Crypto-Shredder', () => {
    it('shreds encryption keys permanently making data unrecoverable', () => {
      const shredder = new CryptoShredder();
      const key = randomBytes(32);
      const backupId = 'backup-999';

      shredder.storeKey(backupId, key);
      expect(shredder.getKey(backupId)).toBeDefined();

      const shredResult = shredder.cryptoShred(backupId, 'Statutory 30-day retention window expired');
      expect(shredResult.shredded).toBe(true);
      expect(shredder.getKey(backupId)).toBeUndefined();
      expect(shredder.isShredded(backupId)).toBe(true);
    });
  });
});
