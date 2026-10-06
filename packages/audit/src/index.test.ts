import {describe,it,expect} from 'vitest';
import {AuditChain} from './index.js';

describe('audit chain',()=>{
  it('links events and verifies an intact chain',()=>{
    const a=new AuditChain();
    a.append({requestId:'r',stage:'intake',message:'created'});
    a.append({requestId:'r',stage:'plan',message:'hashed'});
    expect(a.all()[1].previousHash).toBe(a.all()[0].eventHash);
    expect(a.verify().valid).toBe(true);
  });

  it('detects tampering',()=>{
    const a=new AuditChain();
    a.append({requestId:'r',stage:'intake',message:'created'});
    a.append({requestId:'r',stage:'plan',message:'hashed'});
    (a.all()[0] as any).message='altered';
    expect(a.verify().valid).toBe(false);
  });

  it('generates verifiable Merkle roots and inclusion proofs', () => {
    const a = new AuditChain();
    a.append({ requestId: 'r1', stage: 'intake', message: 'stage 1' });
    a.append({ requestId: 'r1', stage: 'discovery', message: 'stage 2' });
    a.append({ requestId: 'r1', stage: 'plan', message: 'stage 3' });
    a.append({ requestId: 'r1', stage: 'execution', message: 'stage 4' });

    const root = a.getMerkleRoot();
    expect(root).toHaveLength(64);

    const proofSeq2 = a.getProofForSequence(2);
    expect(proofSeq2.root).toBe(root);
    expect(a.verifyEventInclusion(proofSeq2)).toBe(true);

    const exported = a.exportChain();
    expect(exported.valid).toBe(true);
    expect(exported.events).toHaveLength(4);
    expect(exported.merkleRoot).toBe(root);
  });
});

