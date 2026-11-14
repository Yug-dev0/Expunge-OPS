import {assertRescanVerified} from '../../../packages/execution/src/index.js';
import type {VerificationResult} from '../../../packages/shared/src/index.js';

export type VerificationSummary={postgres:boolean;minio:boolean;remainingMatches:number};

export function summarizeVerification(results:VerificationResult[]):VerificationSummary{
  assertRescanVerified(results);
  return {
    postgres:results.find(result=>result.system.toLowerCase().includes('postgres'))?.verified??false,
    minio:results.find(result=>result.system.toLowerCase().includes('minio'))?.verified??false,
    remainingMatches:results.reduce((total,result)=>total+result.remainingMatches,0)
  };
}

// --- Forensic Deep Rescan & Entropy Analysis ---
export function calculateShannonEntropy(str: string): number {
  if (!str || str.length === 0) return 0;
  const frequencies = new Map<string, number>();
  for (const ch of str) {
    frequencies.set(ch, (frequencies.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const count of frequencies.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return Math.round(entropy * 100) / 100;
}

export function forensicScanText(
  text: string,
  customerIdentifiers: string[]
): { detected: boolean; matchedTerms: string[]; maxSimilarity: number } {
  if (!text) return { detected: false, matchedTerms: [], maxSimilarity: 0 };
  const lower = text.toLowerCase();
  const matched: string[] = [];

  for (const term of customerIdentifiers) {
    const cleanTerm = term.trim().toLowerCase();
    if (cleanTerm.length > 3 && lower.includes(cleanTerm)) {
      matched.push(term);
    }
  }

  return {
    detected: matched.length > 0,
    matchedTerms: matched,
    maxSimilarity: matched.length > 0 ? 1.0 : 0.0,
  };
}

export type ForensicRescanReport = {
  verified: boolean;
  residualMatches: number;
  anomaliesDetected: string[];
  entropyScore: number;
  confidenceScore: number; // 0 - 100
};

export function runForensicDeepScan(
  results: VerificationResult[],
  sampledTexts: string[] = [],
  customerIdentifiers: string[] = []
): ForensicRescanReport {
  const anomalies: string[] = [];
  let residualMatches = 0;

  for (const r of results) {
    residualMatches += r.remainingMatches;
    if (!r.verified || r.remainingMatches > 0) {
      anomalies.push(`${r.system}: ${r.remainingMatches} unpurged record(s) remaining`);
    }
  }

  let totalEntropy = 0;
  for (const text of sampledTexts) {
    const entropy = calculateShannonEntropy(text);
    totalEntropy += entropy;
    const scan = forensicScanText(text, customerIdentifiers);
    if (scan.detected) {
      anomalies.push(`Residual customer identifier match in sampled text: [${scan.matchedTerms.join(', ')}]`);
    }
  }

  const avgEntropy = sampledTexts.length > 0 ? Math.round((totalEntropy / sampledTexts.length) * 100) / 100 : 0;
  const verified = residualMatches === 0 && anomalies.length === 0;
  const confidenceScore = verified ? 100 : Math.max(0, 100 - anomalies.length * 25);

  return {
    verified,
    residualMatches,
    anomaliesDetected: anomalies,
    entropyScore: avgEntropy,
    confidenceScore,
  };
}

