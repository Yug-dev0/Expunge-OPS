import type {PlanItem} from '../../../packages/shared/src/index.js';
export type BlastRadius={affectedSystems:number;affectedResources:number;affectedRecords:number;recordsDeleted:number;recordsAnonymized:number;recordsRetained:number;dependentRecords:number;highRisk:boolean;estimatedImpact:'low'|'medium'|'high'};
export function calculateBlastRadius(items:PlanItem[]):BlastRadius{const systems=new Set(items.map(i=>i.system));const affectedRecords=items.reduce((n,i)=>n+i.count,0);const deleted=items.filter(i=>i.action==='delete').reduce((n,i)=>n+i.count,0);const anonymized=items.filter(i=>i.action==='redact'||i.action==='anonymize').reduce((n,i)=>n+i.count,0);const retained=items.filter(i=>i.action==='retain').reduce((n,i)=>n+i.count,0);const dependent=items.reduce((n,i)=>n+(i.dependencyIds?.length ?? 0),0);const highRisk=items.some(i=>i.risk==='high');return {affectedSystems:systems.size,affectedResources:items.length,affectedRecords,recordsDeleted:deleted,recordsAnonymized:anonymized,recordsRetained:retained,dependentRecords:dependent,highRisk,estimatedImpact:highRisk||deleted>10?'high':anonymized>5?'medium':'low'};}

// --- Tarjan Cycle Detection for Foreign Key Dependency Graphs ---
export type GraphEdge = { source: string; target: string; constraintType?: string };

export function findDependencyCycles(nodes: string[], edges: GraphEdge[]): string[][] {
  const adj: Map<string, string[]> = new Map();
  for (const n of nodes) adj.set(n, []);
  for (const e of edges) {
    if (adj.has(e.source)) {
      adj.get(e.source)!.push(e.target);
    }
  }

  let index = 0;
  const indices: Map<string, number> = new Map();
  const lowlinks: Map<string, number> = new Map();
  const onStack: Map<string, boolean> = new Map();
  const stack: string[] = [];
  const sccs: string[][] = [];

  function strongConnect(v: string) {
    indices.set(v, index);
    lowlinks.set(v, index);
    index++;
    stack.push(v);
    onStack.set(v, true);

    const neighbors = adj.get(v) || [];
    for (const w of neighbors) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlinks.set(v, Math.min(lowlinks.get(v)!, lowlinks.get(w)!));
      } else if (onStack.get(w)) {
        lowlinks.set(v, Math.min(lowlinks.get(v)!, indices.get(w)!));
      }
    }

    if (lowlinks.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.set(w, false);
        scc.push(w);
      } while (w !== v);

      // Only record as a cycle if SCC has >1 node or has a direct self-loop
      if (scc.length > 1 || (adj.get(v) || []).includes(v)) {
        sccs.push(scc.reverse());
      }
    }
  }

  for (const n of nodes) {
    if (!indices.has(n)) {
      strongConnect(n);
    }
  }

  return sccs;
}

// --- Multi-Tenant Isolation & Cross-Tenant Leakage Detection ---
export type WorkspaceMembership = {
  customerId: string;
  workspaceId: string;
  workspaceName?: string;
  role: 'owner' | 'admin' | 'member';
};

export type TenantLeakageRisk = {
  targetCustomerId: string;
  affectedSharedWorkspaces: string[];
  coTenantCustomerIds: string[];
  severeRisk: boolean;
  ownershipCount: number;
  details: string;
};

export function detectTenantLeakage(
  customerId: string,
  allMemberships: WorkspaceMembership[]
): TenantLeakageRisk {
  const targetMemberships = allMemberships.filter(m => m.customerId === customerId);
  const ownedWorkspaces = new Set(targetMemberships.filter(m => m.role === 'owner').map(m => m.workspaceId));
  const sharedWorkspaces = new Set<string>();
  const coTenants = new Set<string>();

  for (const m of allMemberships) {
    if (m.customerId !== customerId && ownedWorkspaces.has(m.workspaceId)) {
      sharedWorkspaces.add(m.workspaceId);
      coTenants.add(m.customerId);
    }
  }

  const severeRisk = ownedWorkspaces.size > 0 && coTenants.size > 0;
  const details = severeRisk
    ? `Customer owns ${ownedWorkspaces.size} workspace(s) with ${coTenants.size} active co-tenant(s). Deletion requires workspace transfer or orphan mitigation.`
    : 'No cross-tenant leakage detected. Customer records are cleanly isolated.';

  return {
    targetCustomerId: customerId,
    affectedSharedWorkspaces: Array.from(sharedWorkspaces),
    coTenantCustomerIds: Array.from(coTenants),
    severeRisk,
    ownershipCount: ownedWorkspaces.size,
    details,
  };
}

// --- Cascading Impact Depth & Severity Scoring Engine ---
export type ImpactScore = {
  score: number; // 0 - 100
  level: 'nominal' | 'moderate' | 'critical';
  maxDepth: number;
  fanOutFactor: number;
  breakdown: {
    volumeScore: number;
    riskScore: number;
    depthScore: number;
    systemsScore: number;
  };
};

export function computeImpactScore(items: PlanItem[], edges: GraphEdge[] = []): ImpactScore {
  if (items.length === 0) {
    return {
      score: 0,
      level: 'nominal',
      maxDepth: 0,
      fanOutFactor: 0,
      breakdown: { volumeScore: 0, riskScore: 0, depthScore: 0, systemsScore: 0 },
    };
  }

  // Build adjacency
  const adj: Map<string, string[]> = new Map();
  for (const item of items) adj.set(item.table, []);
  for (const e of edges) {
    if (adj.has(e.source)) adj.get(e.source)!.push(e.target);
  }

  // Compute maximum depth via DFS
  let maxDepth = 0;
  function getDepth(node: string, visited: Set<string>): number {
    visited.add(node);
    let depth = 0;
    for (const neighbor of adj.get(node) || []) {
      if (!visited.has(neighbor)) {
        depth = Math.max(depth, 1 + getDepth(neighbor, new Set(visited)));
      }
    }
    return depth;
  }

  for (const item of items) {
    maxDepth = Math.max(maxDepth, getDepth(item.table, new Set()));
  }

  const fanOuts = Array.from(adj.values()).map(children => children.length);
  const fanOutFactor = fanOuts.length > 0 ? Math.max(...fanOuts) : 0;

  const totalRecords = items.reduce((sum, i) => sum + i.count, 0);
  const highRiskCount = items.filter(i => i.risk === 'high').length;
  const systems = new Set(items.map(i => i.system)).size;

  const volumeScore = Math.min(30, Math.round((totalRecords / 50) * 30));
  const riskScore = Math.min(35, highRiskCount * 12);
  const depthScore = Math.min(20, maxDepth * 7);
  const systemsScore = Math.min(15, systems * 7.5);

  const rawScore = volumeScore + riskScore + depthScore + systemsScore;
  const score = Math.min(100, Math.max(0, rawScore));
  const level = score >= 65 ? 'critical' : score >= 35 ? 'moderate' : 'nominal';

  return {
    score,
    level,
    maxDepth,
    fanOutFactor,
    breakdown: {
      volumeScore,
      riskScore,
      depthScore,
      systemsScore,
    },
  };
}

// --- Orphan Record Detection & Referential Integrity Audit ---
export type ForeignKeyConstraint = {
  childTable: string;
  parentTable: string;
  fkColumn: string;
  onCascade: 'cascade' | 'restrict' | 'set_null' | 'none';
};

export type OrphanRisk = {
  childTable: string;
  parentTable: string;
  fkColumn: string;
  potentialOrphanCount: number;
  cascadeBehavior: string;
  requiresRemediation: boolean;
  recommendation: string;
};

export function detectOrphanRisks(
  items: PlanItem[],
  constraints: ForeignKeyConstraint[]
): OrphanRisk[] {
  const deletedTables = new Set(items.filter(i => i.action === 'delete').map(i => i.table));
  const tableCounts = new Map(items.map(i => [i.table, i.count]));
  const risks: OrphanRisk[] = [];

  for (const c of constraints) {
    if (deletedTables.has(c.parentTable) && !deletedTables.has(c.childTable)) {
      const parentCount = tableCounts.get(c.parentTable) ?? 0;
      const requiresRemediation = c.onCascade === 'restrict' || c.onCascade === 'none';
      risks.push({
        childTable: c.childTable,
        parentTable: c.parentTable,
        fkColumn: c.fkColumn,
        potentialOrphanCount: parentCount,
        cascadeBehavior: c.onCascade,
        requiresRemediation,
        recommendation: requiresRemediation
          ? `Parent table '${c.parentTable}' is scheduled for deletion with non-cascading constraint '${c.onCascade}' on child '${c.childTable}'. Child records will cause foreign key failure or become orphans.`
          : `Handled via automated '${c.onCascade}' constraint cascade.`,
      });
    }
  }

  return risks;
}

// --- Visual Graph Representation (Graphviz DOT Exporter) ---
export function exportGraphvizDOT(items: PlanItem[], edges: GraphEdge[] = []): string {
  const lines: string[] = [
    'digraph ExpungeOpsBlastRadius {',
    '  rankdir=LR;',
    '  node [fontname="Helvetica", fontsize=10, style="filled,rounded", shape=box];',
    '  edge [fontname="Helvetica", fontsize=9];',
  ];

  for (const item of items) {
    const color =
      item.action === 'delete'
        ? '#fee2e2", fillcolor="#fef2f2", fontcolor="#991b1b'
        : item.action === 'redact' || item.action === 'anonymize'
        ? '#fef3c7", fillcolor="#fffbeb", fontcolor="#92400e'
        : '#e0e7ff", fillcolor="#eef2ff", fontcolor="#3730a3';

    const label = `${item.system}\\n${item.table}\\n[${item.action.toUpperCase()} - ${item.count} rows]`;
    lines.push(`  "${item.table}" [label="${label}", color="${color}"];`);
  }

  for (const edge of edges) {
    const style = edge.constraintType === 'foreign_key' ? 'solid' : 'dashed';
    const label = edge.constraintType ?? '';
    lines.push(`  "${edge.source}" -> "${edge.target}" [style="${style}", label="${label}"];`);
  }

  lines.push('}');
  return lines.join('\n');
}

// --- Automated Remediation Proposal Generator ---
export type RemediationProposal = {
  id: string;
  target: string;
  priority: 'p0' | 'p1' | 'p2';
  title: string;
  description: string;
  automatedStrategy: 'reassign_owner' | 'cascade_soft_delete' | 'break_cycle' | 'require_dual_approval';
};

export function generateRemediationProposals(
  items: PlanItem[],
  cycles: string[][] = [],
  orphanRisks: OrphanRisk[] = [],
  leakage?: TenantLeakageRisk
): RemediationProposal[] {
  const proposals: RemediationProposal[] = [];
  let counter = 1;

  // 1. Cycles
  for (const cycle of cycles) {
    proposals.push({
      id: `REM-${counter++}`,
      target: cycle.join(' -> '),
      priority: 'p0',
      title: 'Break Circular Dependency Constraint',
      description: `Circular foreign key references detected between [${cycle.join(', ')}]. Temporarily defer constraint checking in transaction or nullify circular foreign keys before deletion.`,
      automatedStrategy: 'break_cycle',
    });
  }

  // 2. Orphan risks
  for (const orphan of orphanRisks.filter(r => r.requiresRemediation)) {
    proposals.push({
      id: `REM-${counter++}`,
      target: `${orphan.parentTable} -> ${orphan.childTable}`,
      priority: 'p0',
      title: 'Mitigate Referential Orphan Risk',
      description: `Deletion of '${orphan.parentTable}' will leave orphaned '${orphan.childTable}' records under '${orphan.cascadeBehavior}' constraint. Cascade deletion or reassign foreign key '${orphan.fkColumn}' to tombstone/null.`,
      automatedStrategy: 'cascade_soft_delete',
    });
  }

  // 3. Multi-tenant leakage
  if (leakage?.severeRisk) {
    proposals.push({
      id: `REM-${counter++}`,
      target: `Customer ${leakage.targetCustomerId}`,
      priority: 'p0',
      title: 'Transfer Workspace Ownership',
      description: `Customer owns ${leakage.ownershipCount} shared workspace(s) with ${leakage.coTenantCustomerIds.length} co-tenants. Automatically transfer ownership to another admin before account termination.`,
      automatedStrategy: 'reassign_owner',
    });
  }

  // 4. High volume / high risk dual approval
  const totalRecords = items.reduce((sum, i) => sum + i.count, 0);
  const hasHighRisk = items.some(i => i.risk === 'high');
  if (totalRecords > 20 || hasHighRisk) {
    proposals.push({
      id: `REM-${counter++}`,
      target: 'Approval Gate',
      priority: 'p1',
      title: 'Enforce Dual-Control Quorum Signoff',
      description: 'High record volume or high-risk assets detected. Require multi-signatory approval from both Data Protection Officer and Security Lead.',
      automatedStrategy: 'require_dual_approval',
    });
  }

  return proposals;
}

// --- Soft-Delete & CDC Tombstone Propagation Analysis ---
export type TableMetadata = {
  softDeleteColumn?: string;
  emitsCdcTombstone?: boolean;
};

export type TombstoneAnalysis = {
  totalTombstones: number;
  hardDeletions: number;
  softDeletions: number;
  tablesWithSoftDelete: string[];
  downstreamEventCount: number;
  strategySummary: string;
};

export function analyzeTombstonePropagation(
  items: PlanItem[],
  tableMetadata: Record<string, TableMetadata> = {}
): TombstoneAnalysis {
  let hardDeletions = 0;
  let softDeletions = 0;
  let downstreamEvents = 0;
  const softDeleteTables: string[] = [];

  for (const item of items) {
    if (item.action !== 'delete') continue;
    const meta = tableMetadata[item.table];
    if (meta?.softDeleteColumn) {
      softDeletions += item.count;
      softDeleteTables.push(item.table);
    } else {
      hardDeletions += item.count;
    }

    if (meta?.emitsCdcTombstone) {
      downstreamEvents += item.count;
    }
  }

  const totalTombstones = softDeletions;
  const strategySummary =
    softDeletions > 0 && hardDeletions > 0
      ? `Hybrid model: ${softDeletions} records marked via soft-delete, ${hardDeletions} records purged via physical hard delete.`
      : softDeletions > 0
      ? `Full soft-delete: all ${softDeletions} records marked with tombstones for downstream CDC.`
      : `Physical purge: all ${hardDeletions} records permanently expunged from primary storage.`;

  return {
    totalTombstones,
    hardDeletions,
    softDeletions,
    tablesWithSoftDelete: Array.from(new Set(softDeleteTables)),
    downstreamEventCount: downstreamEvents,
    strategySummary,
  };
}







