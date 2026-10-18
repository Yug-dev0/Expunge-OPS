import { describe, it, expect } from 'vitest';
import {
  findDependencyCycles,
  detectTenantLeakage,
  computeImpactScore,
  detectOrphanRisks,
  exportGraphvizDOT,
  generateRemediationProposals,
  analyzeTombstonePropagation,
} from './index.js';
import type { PlanItem } from '../../../packages/shared/src/index.js';

describe('Advanced Blast Radius & Graph Analysis', () => {
  const sampleItems: PlanItem[] = [
    {
      id: 'item-1',
      system: 'PostgreSQL',
      table: 'organizations',
      label: 'Owned Workspace',
      classification: 'deletable',
      action: 'delete',
      count: 1,
      fields: ['id', 'name'],
      dependencyIds: ['item-2'],
      risk: 'high',
    },
    {
      id: 'item-2',
      system: 'PostgreSQL',
      table: 'organization_members',
      label: 'Workspace Memberships',
      classification: 'deletable',
      action: 'delete',
      count: 4,
      fields: ['id', 'user_id'],
      dependencyIds: [],
      risk: 'medium',
    },
    {
      id: 'item-3',
      system: 'MinIO',
      table: 'customer-uploads',
      label: 'Uploads',
      classification: 'deletable',
      action: 'delete',
      count: 15,
      fields: ['key'],
      dependencyIds: [],
      risk: 'high',
    },
  ];

  describe('Tarjan Cycle Detection', () => {
    it('detects circular dependencies in relational graphs', () => {
      const nodes = ['users', 'workspaces', 'invitations'];
      const edges = [
        { source: 'users', target: 'workspaces' },
        { source: 'workspaces', target: 'invitations' },
        { source: 'invitations', target: 'users' },
      ];
      const cycles = findDependencyCycles(nodes, edges);
      expect(cycles).toHaveLength(1);
      expect(cycles[0]).toEqual(expect.arrayContaining(['users', 'workspaces', 'invitations']));
    });

    it('returns empty array for acyclic DAGs', () => {
      const nodes = ['orders', 'order_items', 'payments'];
      const edges = [
        { source: 'orders', target: 'order_items' },
        { source: 'orders', target: 'payments' },
      ];
      const cycles = findDependencyCycles(nodes, edges);
      expect(cycles).toHaveLength(0);
    });
  });

  describe('Multi-Tenant Leakage Detection', () => {
    it('detects when an owner deletion impacts other tenant members', () => {
      const memberships = [
        { customerId: 'CUST-9001', workspaceId: 'WS-ACME', role: 'owner' as const },
        { customerId: 'CUST-9002', workspaceId: 'WS-ACME', role: 'member' as const },
        { customerId: 'CUST-9003', workspaceId: 'WS-ACME', role: 'member' as const },
      ];
      const leakage = detectTenantLeakage('CUST-9001', memberships);
      expect(leakage.severeRisk).toBe(true);
      expect(leakage.coTenantCustomerIds).toEqual(expect.arrayContaining(['CUST-9002', 'CUST-9003']));
      expect(leakage.affectedSharedWorkspaces).toContain('WS-ACME');
    });

    it('reports no leakage for solo tenant', () => {
      const memberships = [
        { customerId: 'CUST-1042', workspaceId: 'WS-SOLO', role: 'owner' as const },
      ];
      const leakage = detectTenantLeakage('CUST-1042', memberships);
      expect(leakage.severeRisk).toBe(false);
      expect(leakage.coTenantCustomerIds).toHaveLength(0);
    });
  });

  describe('Impact Depth & Severity Scoring', () => {
    it('computes composite blast score and max depth', () => {
      const edges = [{ source: 'organizations', target: 'organization_members' }];
      const score = computeImpactScore(sampleItems, edges);
      expect(score.score).toBeGreaterThan(30);
      expect(score.maxDepth).toBe(1);
      expect(score.fanOutFactor).toBe(1);
      expect(['moderate', 'critical']).toContain(score.level);
    });
  });

  describe('Orphan Risk Detection', () => {
    it('flags child records with restrict constraint when parent is deleted', () => {
      const constraints = [
        {
          childTable: 'organization_members',
          parentTable: 'organizations',
          fkColumn: 'organization_id',
          onCascade: 'restrict' as const,
        },
      ];
      // When organizations is deleted but organization_members is not in plan:
      const itemsParentOnly: PlanItem[] = [
        {
          id: 'item-1',
          system: 'PostgreSQL',
          table: 'organizations',
          label: 'Org',
          classification: 'deletable',
          action: 'delete',
          count: 1,
          fields: [],
          dependencyIds: [],
          risk: 'high',
        },
      ];
      const orphans = detectOrphanRisks(itemsParentOnly, constraints);
      expect(orphans).toHaveLength(1);
      expect(orphans[0].requiresRemediation).toBe(true);
      expect(orphans[0].recommendation).toContain('restrict');
    });
  });

  describe('Graphviz DOT Export', () => {
    it('generates valid DOT graph representation', () => {
      const dot = exportGraphvizDOT(sampleItems, [{ source: 'organizations', target: 'organization_members' }]);
      expect(dot).toContain('digraph ExpungeOpsBlastRadius');
      expect(dot).toContain('"organizations"');
      expect(dot).toContain('"organization_members"');
      expect(dot).toContain('"customer-uploads"');
      expect(dot).toContain('->');
    });
  });

  describe('Automated Remediation Proposals', () => {
    it('generates P0 remediation proposal for co-tenant risk', () => {
      const leakage = detectTenantLeakage('CUST-9001', [
        { customerId: 'CUST-9001', workspaceId: 'WS-1', role: 'owner' as const },
        { customerId: 'CUST-9002', workspaceId: 'WS-1', role: 'member' as const },
      ]);
      const proposals = generateRemediationProposals(sampleItems, [], [], leakage);
      expect(proposals.some(p => p.automatedStrategy === 'reassign_owner')).toBe(true);
    });
  });

  describe('Tombstone & Soft-Delete Propagation', () => {
    it('tallies soft deletes and downstream CDC tombstones', () => {
      const metadata = {
        organizations: { softDeleteColumn: 'deleted_at', emitsCdcTombstone: true },
        'customer-uploads': { emitsCdcTombstone: false },
      };
      const result = analyzeTombstonePropagation(sampleItems, metadata);
      expect(result.softDeletions).toBe(1); // organizations
      expect(result.hardDeletions).toBe(19); // 4 organization_members + 15 uploads
      expect(result.downstreamEventCount).toBe(1);
    });
  });
});
