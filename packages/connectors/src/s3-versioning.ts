export type S3ObjectVersion = {
  key: string;
  versionId: string;
  isLatest: boolean;
  isDeleteMarker: boolean;
  size: number;
  lastModified: string;
};

export interface S3VersionedClient {
  listObjectVersions(bucket: string, prefix: string): Promise<S3ObjectVersion[]>;
  deleteObjectVersion(bucket: string, key: string, versionId: string): Promise<void>;
}

export class InMemoryS3VersionedClient implements S3VersionedClient {
  private versions: Map<string, S3ObjectVersion[]> = new Map();

  constructor(initialVersions: Record<string, S3ObjectVersion[]> = {}) {
    for (const [bucket, list] of Object.entries(initialVersions)) {
      this.versions.set(bucket, [...list]);
    }
  }

  async listObjectVersions(bucket: string, prefix: string): Promise<S3ObjectVersion[]> {
    const list = this.versions.get(bucket) || [];
    return list.filter(v => v.key.startsWith(prefix));
  }

  async deleteObjectVersion(bucket: string, key: string, versionId: string): Promise<void> {
    const list = this.versions.get(bucket) || [];
    const filtered = list.filter(v => !(v.key === key && v.versionId === versionId));
    this.versions.set(bucket, filtered);
  }

  addVersion(bucket: string, version: S3ObjectVersion): void {
    const list = this.versions.get(bucket) || [];
    list.push(version);
    this.versions.set(bucket, list);
  }
}

export class S3VersioningManager {
  constructor(private readonly client: S3VersionedClient) {}

  async discoverVersions(bucket: string, prefix: string): Promise<{ versions: S3ObjectVersion[]; deleteMarkers: S3ObjectVersion[] }> {
    const all = await this.client.listObjectVersions(bucket, prefix);
    const versions = all.filter(v => !v.isDeleteMarker);
    const deleteMarkers = all.filter(v => v.isDeleteMarker);
    return { versions, deleteMarkers };
  }

  async purgeAllVersions(bucket: string, prefix: string): Promise<{ purgedVersions: number; purgedDeleteMarkers: number }> {
    const { versions, deleteMarkers } = await this.discoverVersions(bucket, prefix);
    let purgedVersions = 0;
    let purgedDeleteMarkers = 0;

    for (const v of versions) {
      await this.client.deleteObjectVersion(bucket, v.key, v.versionId);
      purgedVersions++;
    }

    for (const dm of deleteMarkers) {
      await this.client.deleteObjectVersion(bucket, dm.key, dm.versionId);
      purgedDeleteMarkers++;
    }

    return { purgedVersions, purgedDeleteMarkers };
  }

  async verifyPermanentErasure(bucket: string, prefix: string): Promise<{ clean: boolean; remainingCount: number; details: string }> {
    const { versions, deleteMarkers } = await this.discoverVersions(bucket, prefix);
    const totalRemaining = versions.length + deleteMarkers.length;
    return {
      clean: totalRemaining === 0,
      remainingCount: totalRemaining,
      details: totalRemaining === 0
        ? 'Permanent S3 erasure verified: 0 versions or delete markers remain in bucket'
        : `${totalRemaining} unpurged versions or delete markers linger in bucket`,
    };
  }
}
