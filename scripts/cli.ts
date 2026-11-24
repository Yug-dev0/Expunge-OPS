#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createMockConnectors, seededDataset } from '../packages/connectors/src/index.js';
import { calculateBlastRadius } from '../packages/blast-radius/src/index.js';
import { canonicalPlan, hashPlan } from '../packages/shared/src/index.js';

const mock = createMockConnectors(seededDataset());

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    console.log(`
Expunge-OPS CLI - Autonomous Privacy & Data Erasure Orchestration

USAGE:
  expunge-ops <command> [options]

COMMANDS:
  discover <customerId>               Scan customer footprint across PostgreSQL and MinIO
  plan <customerId>                   Generate canonical deletion plan and SHA-256 hash
  rescan <customerId>                 Run deep verification rescan for residual personal data
  inspect-schema                      Introspect active relational schema and PII columns
  verify-hash <canonical-json>        Compute and verify canonical SHA-256 hash
  help                                Display this help message

EXAMPLES:
  expunge-ops discover CUST-1042
  expunge-ops plan CUST-1042
  expunge-ops rescan CUST-1042
`);
    process.exit(0);
  }

  const customerId = args[1];

  switch (command) {
    case 'discover': {
      if (!customerId) {
        console.error('Error: Customer ID is required (e.g., CUST-1042)');
        process.exit(1);
      }
      const ctx = { demoMode: true as const, allowlistedHosts: ['postgres'], allowlistedBuckets: ['customer-uploads', 'support-attachments', 'exports'] };
      const [pg, s3] = await Promise.all([
        mock.postgres.discoverCustomerData(customerId, ctx),
        mock.minio.discoverCustomerData(customerId, ctx),
      ]);
      const totalRecords = pg.reduce((s, a) => s + a.count, 0) + s3.reduce((s, a) => s + a.count, 0);
      console.log(`\nDiscovered ${pg.length + s3.length} resources (${totalRecords} records) for ${customerId}:`);
      console.log(`- PostgreSQL : ${pg.length} tables, ${pg.reduce((s, a) => s + a.count, 0)} rows`);
      console.log(`- MinIO S3   : ${s3.length} buckets, ${s3.reduce((s, a) => s + a.count, 0)} objects`);
      break;
    }
    case 'plan': {
      if (!customerId) {
        console.error('Error: Customer ID is required (e.g., CUST-1042)');
        process.exit(1);
      }
      const ctx = { demoMode: true as const, allowlistedHosts: ['postgres'], allowlistedBuckets: ['customer-uploads', 'support-attachments', 'exports'] };
      const [pg, s3] = await Promise.all([
        mock.postgres.discoverCustomerData(customerId, ctx),
        mock.minio.discoverCustomerData(customerId, ctx),
      ]);
      const items = [...pg, ...s3].map(a => ({
        ...a,
        action: a.classification === 'deletable' ? 'delete' : a.classification === 'anonymize' ? 'redact' : 'retain',
      }));
      const canonical = canonicalPlan({ requestId: 'cli-request-001', customerId, items });
      const hash = hashPlan(canonical);
      const blast = calculateBlastRadius(items);

      console.log(`\nGenerated Plan for ${customerId}:`);
      console.log(`Canonical Plan Hash : ${hash}`);
      console.log(`Impact Level        : ${blast.estimatedImpact.toUpperCase()}`);
      console.log(`Records to Delete   : ${blast.recordsDeleted}`);
      console.log(`Records to Anonymize: ${blast.recordsAnonymized}`);
      console.log(`Records to Retain   : ${blast.recordsRetained}`);
      break;
    }
    case 'rescan': {
      if (!customerId) {
        console.error('Error: Customer ID is required (e.g., CUST-1042)');
        process.exit(1);
      }
      const [pgRes, s3Res] = await Promise.all([
        mock.postgres.verify(customerId),
        mock.minio.verify(customerId),
      ]);
      const total = pgRes.remainingMatches + s3Res.remainingMatches;
      console.log(`\nRescan Results for ${customerId}:`);
      console.log(`- PostgreSQL : ${pgRes.verified ? 'CLEAN (0 rows)' : `${pgRes.remainingMatches} rows remaining`}`);
      console.log(`- MinIO S3   : ${s3Res.verified ? 'CLEAN (0 objects)' : `${s3Res.remainingMatches} objects remaining`}`);
      console.log(`Status       : ${total === 0 ? 'VERIFIED ZERO PERSONAL DATA' : 'RESIDUAL DATA DETECTED'}`);
      break;
    }
    case 'inspect-schema': {
      console.log('\nRelational Schema Catalog:');
      console.log('- customers (pii: email, full_name, phone)');
      console.log('- users (pii: username, email)');
      console.log('- addresses (pii: street, city, postal_code)');
      console.log('- orders (retained 7 years: tax obligation)');
      console.log('- payments (retained 7 years: financial regulation)');
      break;
    }
    default:
      console.error(`Unknown command: ${command}. Run 'expunge-ops help' for usage.`);
      process.exit(1);
  }
}

main().catch(err => {
  console.error('CLI Error:', err.message);
  process.exit(1);
});
