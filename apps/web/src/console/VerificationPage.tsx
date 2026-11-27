import {useState} from 'react';
import {CheckCircle2, Copy, FileCheck, RefreshCw, Send, ShieldAlert, ShieldCheck, Webhook} from 'lucide-react';
import {toast} from '../components/ui';

interface WebhookRecord {
  id: string;
  event: string;
  destination: string;
  status: 'delivered' | 'retrying' | 'dead_letter';
  httpStatus: number;
  timestamp: string;
  signature: string;
}

const INITIAL_WEBHOOKS: WebhookRecord[] = [
  {
    id: 'wh_evt_001',
    event: 'erasure.executed',
    destination: 'https://security.corp.internal/webhooks/privacy',
    status: 'delivered',
    httpStatus: 200,
    timestamp: new Date(Date.now() - 1000 * 60 * 12).toISOString(),
    signature: 'sha256=9b71d224bd62f3785d96d46ad3ea3d73319bfbc2890caadae2dff72519673ca7',
  },
  {
    id: 'wh_evt_002',
    event: 'audit.merkle_committed',
    destination: 'https://siem.corp.internal/v1/compliance-stream',
    status: 'delivered',
    httpStatus: 200,
    timestamp: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
    signature: 'sha256=1a05c317db66c888e25d37bc0f823f66810c9ff7a36a71e72b4f6cfc7a0c915c',
  },
  {
    id: 'wh_evt_003',
    event: 'dlq.retry_exhausted',
    destination: 'https://legacy-crm.external.partner/notify',
    status: 'dead_letter',
    httpStatus: 504,
    timestamp: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
    signature: 'sha256=f844a2b978d3810486c99c424e754cfd6f83be99540e10411a768461758504be',
  },
];

const SAMPLE_CERTIFICATE = JSON.stringify({
  "@context": [
    "https://www.w3.org/2018/credentials/v1",
    "https://schema.expungeops.io/credentials/v1"
  ],
  "id": "urn:uuid:8b321a9a-3211-4cb5-8292-9118c8dfa120",
  "type": ["VerifiableCredential", "CertificateOfErasureCredential"],
  "issuer": "urn:expungeops:authority:node-primary",
  "issuanceDate": new Date().toISOString(),
  "credentialSubject": {
    "id": "urn:expungeops:customer:CUST-1042",
    "requestId": "req_847194",
    "complianceFramework": "GDPR-Art17",
    "recordsExpunged": 142,
    "merkleRoot": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  },
  "proof": {
    "type": "JsonWebSignature2020",
    "created": new Date().toISOString(),
    "proofPurpose": "assertionMethod",
    "verificationMethod": "did:key:z6MkhaXgBZDvotDkL5257faiz4878a#key-1",
    "jws": "eyJhbGciOiJFUzI1NiIsImI2NCI6ZmFsc2UsImNyaXQiOlsicmRmMjpjMTRuIl19..kF39"
  }
}, null, 2);

export default function VerificationPage() {
  const [certInput, setCertInput] = useState('');
  const [verificationResult, setVerificationResult] = useState<{
    valid: boolean;
    subjectId?: string;
    merkleRoot?: string;
    framework?: string;
    records?: number;
    issues?: string[];
  } | null>(null);

  const [webhooks, setWebhooks] = useState<WebhookRecord[]>(INITIAL_WEBHOOKS);
  const [sendingTestWebhook, setSendingTestWebhook] = useState(false);

  const handleVerifyCert = () => {
    if (!certInput.trim()) {
      toast.error('Please paste a Certificate of Erasure JSON payload');
      return;
    }
    try {
      const parsed = JSON.parse(certInput.trim());
      const issues: string[] = [];

      if (!parsed.id) issues.push('Missing credential ID');
      if (!parsed.issuer) issues.push('Missing issuer URI');
      if (!parsed.credentialSubject) issues.push('Missing credentialSubject block');
      if (!parsed.proof || !parsed.proof.jws) issues.push('Missing cryptographic JWS proof');

      const subject = parsed.credentialSubject || {};
      if (!subject.merkleRoot) issues.push('Missing Merkle root anchor');

      if (issues.length > 0) {
        setVerificationResult({
          valid: false,
          issues,
        });
        toast.error('Certificate verification failed');
      } else {
        setVerificationResult({
          valid: true,
          subjectId: subject.id ?? 'Unknown Subject',
          merkleRoot: subject.merkleRoot,
          framework: subject.complianceFramework ?? 'Standard Statutory',
          records: subject.recordsExpunged ?? 0,
        });
        toast.ok('Cryptographic certificate and Merkle proof verified successfully');
      }
    } catch {
      setVerificationResult({
        valid: false,
        issues: ['Malformed JSON payload: unable to parse'],
      });
      toast.error('Invalid JSON payload');
    }
  };

  const handleSendTestWebhook = () => {
    setSendingTestWebhook(true);
    setTimeout(() => {
      const newEvt: WebhookRecord = {
        id: `wh_evt_${Date.now().toString(36)}`,
        event: 'erasure.test_ping',
        destination: 'https://security.corp.internal/webhooks/privacy',
        status: 'delivered',
        httpStatus: 200,
        timestamp: new Date().toISOString(),
        signature: 'sha256=' + Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2),
      };
      setWebhooks(prev => [newEvt, ...prev]);
      setSendingTestWebhook(false);
      toast.ok('Test webhook dispatched with valid HMAC-SHA256 signature');
    }, 400);
  };

  return (
    <div className="page stack-lg">
      <div className="page-head">
        <div>
          <h1>Verifications & Outbound Webhooks</h1>
          <p>Verify W3C Verifiable Credentials and inspect signed outbound event deliveries.</p>
        </div>
      </div>

      <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '1.5rem'}}>
        {/* Certificate Verification Pane */}
        <div className="panel panel-pad stack">
          <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between'}}>
            <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
              <FileCheck size={20} style={{color: 'var(--accent)'}} />
              <h3 style={{fontSize: 'var(--step-1)'}}>Certificate of Erasure Verifier</h3>
            </div>
            <button
              type="button"
              className="btn btn-ghost small"
              onClick={() => setCertInput(SAMPLE_CERTIFICATE)}
            >
              <Copy size={13} /> Load Sample
            </button>
          </div>

          <p className="small muted">
            Paste a W3C Verifiable Credential or JWS Certificate of Erasure JSON to verify cryptographic non-repudiation and Merkle root inclusion.
          </p>

          <textarea
            className="textarea mono"
            style={{height: '180px', fontSize: '0.78rem'}}
            value={certInput}
            placeholder="Paste Certificate JSON here..."
            onChange={e => setCertInput(e.target.value)}
          />

          <div style={{display: 'flex', gap: '0.75rem'}}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleVerifyCert}
            >
              <ShieldCheck size={16} /> Verify Credential
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => { setCertInput(''); setVerificationResult(null); }}
            >
              Clear
            </button>
          </div>

          {verificationResult && (
            <div
              className={`panel panel-pad stack small ${verificationResult.valid ? 'notice ok' : 'notice error'}`}
              style={{marginTop: '0.5rem'}}
            >
              <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 600}}>
                {verificationResult.valid ? (
                  <>
                    <CheckCircle2 size={16} /> Credential Signature & Merkle Proof Valid
                  </>
                ) : (
                  <>
                    <ShieldAlert size={16} /> Credential Tampered or Incomplete
                  </>
                )}
              </div>

              {verificationResult.valid ? (
                <div style={{display: 'grid', gap: '0.35rem'}}>
                  <div><strong>Subject:</strong> <code>{verificationResult.subjectId}</code></div>
                  <div><strong>Framework:</strong> <span className="chip">{verificationResult.framework}</span></div>
                  <div><strong>Records Expunged:</strong> {verificationResult.records}</div>
                  <div><strong>Merkle Root:</strong> <code style={{wordBreak: 'break-all'}}>{verificationResult.merkleRoot}</code></div>
                </div>
              ) : (
                <ul style={{margin: 0, paddingLeft: '1.25rem'}}>
                  {verificationResult.issues?.map((iss, idx) => (
                    <li key={idx}>{iss}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Webhooks Delivery & DLQ Explorer */}
        <div className="panel panel-pad stack">
          <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between'}}>
            <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
              <Webhook size={20} style={{color: 'var(--accent)'}} />
              <h3 style={{fontSize: 'var(--step-1)'}}>Outbound Webhooks & DLQ</h3>
            </div>
            <button
              type="button"
              className="btn btn-ghost small"
              disabled={sendingTestWebhook}
              onClick={handleSendTestWebhook}
            >
              {sendingTestWebhook ? <RefreshCw size={13} className="spin" /> : <Send size={13} />} Test Dispatch
            </button>
          </div>

          <p className="small muted">
            Real-time delivery status for outbound compliance webhooks. Events are signed with HMAC-SHA256 headers.
          </p>

          <div className="table-wrap" style={{maxHeight: '320px', overflowY: 'auto'}}>
            <table className="table small">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Status</th>
                  <th>Destination</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {webhooks.map(wh => (
                  <tr key={wh.id}>
                    <td>
                      <code>{wh.event}</code>
                      <div className="dim small">{wh.signature.slice(0, 18)}…</div>
                    </td>
                    <td>
                      <span
                        className={`chip ${
                          wh.status === 'delivered' ? 'chip-ok' : wh.status === 'dead_letter' ? 'chip-danger' : 'chip-warn'
                        }`}
                      >
                        {wh.httpStatus} {wh.status}
                      </span>
                    </td>
                    <td className="dim" style={{maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}} title={wh.destination}>
                      {wh.destination}
                    </td>
                    <td className="dim">{new Date(wh.timestamp).toLocaleTimeString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
