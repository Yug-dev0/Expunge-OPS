import {createHash,randomUUID} from 'node:crypto';
import {type AuditEvent,type Stage, MerkleTree, hashLeaf, type MerkleProof} from '../../../packages/shared/src/index.js';

export class AuditChain{
  private events:AuditEvent[]=[];

  private digest(e:Pick<AuditEvent,'id'|'at'|'sequence'|'requestId'|'stage'|'actor'|'message'|'planHash'|'details'|'previousHash'>){
    return createHash('sha256').update(JSON.stringify({id:e.id,at:e.at,sequence:e.sequence,requestId:e.requestId,stage:e.stage,actor:e.actor,message:e.message,planHash:e.planHash??null,details:e.details??null,previousHash:e.previousHash})).digest('hex');
  }

  append(input:{requestId:string;stage:Stage;message:string;actor?:AuditEvent['actor'];planHash?:string;details?:Record<string,unknown>}){
    const previousHash=this.events.at(-1)?.eventHash??'GENESIS';
    const id=randomUUID(),at=new Date().toISOString(),sequence=this.events.length+1;
    const item:AuditEvent={id,at,sequence,requestId:input.requestId,stage:input.stage,actor:input.actor??'system',message:input.message,planHash:input.planHash,details:input.details,previousHash,eventHash:this.digest({id,at,sequence,requestId:input.requestId,stage:input.stage,actor:input.actor??'system',message:input.message,planHash:input.planHash,details:input.details,previousHash})};
    this.events.push(item);
    return item;
  }

  all(){
    return [...this.events];
  }

  getMerkleTree(): MerkleTree {
    const leaves = this.events.map(e => hashLeaf(e.eventHash));
    return new MerkleTree(leaves);
  }

  getMerkleRoot(): string {
    return this.getMerkleTree().getRoot();
  }

  getProofForSequence(sequence: number): MerkleProof {
    const idx = sequence - 1;
    if (idx < 0 || idx >= this.events.length) {
      throw new Error(`Audit sequence ${sequence} not found (chain length: ${this.events.length})`);
    }
    return this.getMerkleTree().getProof(idx);
  }

  verifyEventInclusion(proof: MerkleProof): boolean {
    return MerkleTree.verifyProof(proof) && proof.root === this.getMerkleRoot();
  }

  exportChain(): { events: AuditEvent[]; merkleRoot: string; valid: boolean; reason: string } {
    const verification = this.verify();
    return {
      events: this.all(),
      merkleRoot: this.getMerkleRoot(),
      valid: verification.valid,
      reason: verification.reason,
    };
  }

  verify(){
    let previous='GENESIS';
    for(const [index,e] of this.events.entries()){
      if(e.sequence!==index+1||e.previousHash!==previous)return {valid:false,reason:`chain link ${e.sequence} is invalid`};
      if(this.digest(e)!==e.eventHash)return {valid:false,reason:`event ${e.sequence} hash is invalid`};
      previous=e.eventHash;
    }
    return {valid:true,reason:'audit chain verified'};
  }
}

