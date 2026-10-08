import type {Classification, ComplianceFramework} from '../../../packages/shared/src/index.js';

export type PlanAction = 'delete' | 'redact' | 'retain';
export type RetentionRule = {
  system: 'PostgreSQL' | 'MinIO';
  resource: string;
  label: string;
  classification: Classification;
  basis: string;
  retention?: string;
  risk: 'low' | 'medium' | 'high';
  framework?: ComplianceFramework;
};

/**
 * The erasure policy every connector classifies against. Discovery never decides
 * what happens to a record on its own; it looks the resource up here.
 */
export const RETENTION_POLICY: {version: string; rules: RetentionRule[]} = {
  version: '2026.10',
  rules: [
    {system: 'PostgreSQL', resource: 'customers', label: 'Customer profile', classification: 'anonymize', basis: 'Anchors retained financial records, so identifying fields are redacted instead of deleted', risk: 'high'},
    {system: 'PostgreSQL', resource: 'users', label: 'Login accounts', classification: 'deletable', basis: 'GDPR Art. 17 / CCPA § 1798.105 right to erasure', risk: 'high'},
    {system: 'PostgreSQL', resource: 'addresses', label: 'Saved addresses', classification: 'deletable', basis: 'GDPR Art. 17 / LGPD Art. 18 right to erasure', risk: 'high'},
    {system: 'PostgreSQL', resource: 'orders', label: 'Order history', classification: 'retain', basis: 'Tax and accounting record-keeping obligation', retention: '7 years', risk: 'medium'},
    {system: 'PostgreSQL', resource: 'order_items', label: 'Order line items', classification: 'retain', basis: 'Part of the retained order record', retention: '7 years', risk: 'low'},
    {system: 'PostgreSQL', resource: 'payments', label: 'Payment records', classification: 'retain', basis: 'Financial regulation and chargeback evidence', retention: '7 years', risk: 'high'},
    {system: 'PostgreSQL', resource: 'support_tickets', label: 'Support tickets', classification: 'anonymize', basis: 'Ticket metrics stay; subject lines are redacted', risk: 'medium'},
    {system: 'PostgreSQL', resource: 'support_messages', label: 'Support messages', classification: 'anonymize', basis: 'Conversation bodies contain free-text personal data', risk: 'medium'},
    {system: 'PostgreSQL', resource: 'analytics_events', label: 'Product analytics', classification: 'deletable', basis: 'No lawful basis once consent is withdrawn', risk: 'medium'},
    {system: 'PostgreSQL', resource: 'marketing_profiles', label: 'Marketing profile', classification: 'deletable', basis: 'Consent-based processing ends on erasure', risk: 'high'},
    {system: 'PostgreSQL', resource: 'audit_records', label: 'Compliance audit log', classification: 'retain', basis: 'Evidence of consent and erasure must be kept', retention: '6 years', risk: 'low'},
    {system: 'PostgreSQL', resource: 'organizations', label: 'Owned workspaces', classification: 'deletable', basis: 'Workspace created and owned by the data subject', risk: 'high'},
    {system: 'PostgreSQL', resource: 'organization_members', label: 'Workspace memberships', classification: 'deletable', basis: 'Membership links the subject to a workspace', risk: 'medium'},
    {system: 'MinIO', resource: 'customer-uploads', label: 'Customer uploads', classification: 'deletable', basis: 'User-provided files with no retention requirement', risk: 'high'},
    {system: 'MinIO', resource: 'support-attachments', label: 'Support attachments', classification: 'deletable', basis: 'Files attached to closed support conversations', risk: 'high'},
    {system: 'MinIO', resource: 'exports', label: 'Data exports', classification: 'deletable', basis: 'Generated copies of personal data', risk: 'high'},
    // Framework-specific statutory overrides
    {system: 'PostgreSQL', resource: 'health_records', label: 'Protected Health Information', classification: 'retain', basis: 'HIPAA 45 CFR § 164.526 mandatory 6-year retention', retention: '6 years', risk: 'high', framework: 'HIPAA'},
    {system: 'PostgreSQL', resource: 'consent_receipts', label: 'Consent Evidence', classification: 'retain', basis: 'LGPD Art. 8 proof of lawful consent', retention: '5 years', risk: 'low', framework: 'LGPD'},
    {system: 'PostgreSQL', resource: 'dispute_records', label: 'Commercial Disputes', classification: 'retain', basis: 'PIPEDA Schedule 1 Principle 4.9.6 unresolved dispute lock', retention: '1 year', risk: 'high', framework: 'PIPEDA'},
  ],
};

export const actionForClassification = (classification: Classification): PlanAction => classification === 'deletable' ? 'delete' : classification === 'anonymize' ? 'redact' : 'retain';

export type DynamicPredicate = (context: { tenantId?: string; customerId?: string; createdAt?: string; tags?: string[] }) => boolean;

export type CustomRetentionRule = RetentionRule & {
  id?: string;
  predicate?: DynamicPredicate;
  priority?: number;
};

export class RetentionRuleRegistry {
  private customRules: CustomRetentionRule[] = [];

  registerRule(rule: CustomRetentionRule): void {
    this.customRules.push(rule);
    this.customRules.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  evaluate(
    system: string,
    resource: string,
    context?: { tenantId?: string; customerId?: string; createdAt?: string; tags?: string[]; framework?: ComplianceFramework }
  ): RetentionRule {
    for (const rule of this.customRules) {
      if (rule.system === system && rule.resource === resource) {
        if (!rule.predicate || (context && rule.predicate(context))) {
          return rule;
        }
      }
    }
    return ruleFor(system, resource, context?.framework);
  }

  clear(): void {
    this.customRules = [];
  }
}

export const globalRuleRegistry = new RetentionRuleRegistry();

/** Unknown resources are retained and flagged for review: the safe default is never to delete what the policy does not name. */
export function ruleFor(system: string, resource: string, framework?: ComplianceFramework): RetentionRule {
  if (framework) {
    const frameworkMatch = RETENTION_POLICY.rules.find(rule => rule.system === system && rule.resource === resource && rule.framework === framework);
    if (frameworkMatch) return frameworkMatch;
  }
  return RETENTION_POLICY.rules.find(rule => rule.system === system && rule.resource === resource && !rule.framework)
    ?? {system: system === 'MinIO' ? 'MinIO' : 'PostgreSQL', resource, label: resource, classification: 'retain', basis: 'No policy rule names this resource; retained pending review', risk: 'high'};
}

