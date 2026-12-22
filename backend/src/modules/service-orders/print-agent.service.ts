import { Injectable, NotFoundException, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createHash, randomBytes } from 'crypto';
import { trackingBase, trackingQr } from './tracking-links';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const secret=()=>randomBytes(32).toString('hex');
@Injectable()
export class PrintAgentService {
  constructor(private db:DataSource){}
  async createAgent(tenant:string,name:string){
    name=String(name||'').trim().slice(0,100);
    if(!name)throw new BadRequestException('Informe o nome do agente');
    const code=secret();
    return this.db.transaction(async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[tenant]);
      const [row]=await tx.query('SELECT id FROM print_agents WHERE tenant_id=$1 AND automatic AND active',[tenant]);
      const [agent]=await tx.query("INSERT INTO print_agents(tenant_id,name,pairing_hash,pairing_expires,automatic) VALUES($1,$2,$3,NOW()+INTERVAL '10 minutes',$4) RETURNING id,name",[tenant,name,hash(code),!row]);
      return {...agent,code};
    });
  }
  async pair(code:string){
    if(!/^[0-9a-f]{64}$/.test(String(code)))throw new UnauthorizedException();
    const token=secret();
    const [agent]=await this.db.query('WITH updated AS (UPDATE print_agents SET token_hash=$1,pairing_hash=NULL,pairing_expires=NULL,last_seen=NOW() WHERE pairing_hash=$2 AND pairing_expires>NOW() AND active RETURNING id,name) SELECT * FROM updated',[hash(token),hash(code)]);
    if(!agent)throw new UnauthorizedException('Código inválido ou expirado');
    return {...agent,token};
  }
  private async agent(header:string){
    const token=String(header||'').replace(/^Bearer /,'');
    if(!/^[0-9a-f]{64}$/.test(token))throw new UnauthorizedException();
    const [agent]=await this.db.query('SELECT id,tenant_id,automatic FROM print_agents WHERE token_hash=$1 AND active',[hash(token)]);
    if(!agent)throw new UnauthorizedException();
    return agent;
  }
  async enqueue(id:string,tenant:string,kind:'automatic'|'manual',actor?:string){
    const [o]=await this.db.query(`SELECT o.id,o.number,o.equipment,o.brand,o.model,o.serial_number,o.accessories,o.damage,o.customer_report,o.opened_at,c.name AS customer
      FROM service_orders o LEFT JOIN customers c ON c.id=o.customer_id AND c.tenant_id=o.tenant_id WHERE o.id=$1 AND o.tenant_id=$2`,[id,tenant]);
    if(!o)throw new NotFoundException();
    const qr=(await trackingQr(trackingBase()+'/service-orders/'+id)).toString('base64');
    const payload={...o,qr,title:'ORDEM DE SERVIÇO',paper:'A4'};
    await this.db.query(`INSERT INTO print_jobs(tenant_id,order_id,kind,payload,requested_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[tenant,id,kind,JSON.stringify(payload),actor||null]);
    return {ok:true};
  }
  async poll(header:string,body:any){
    const agent=await this.agent(header);
    await this.db.query('UPDATE print_agents SET last_seen=NOW(),printer=$1,simulation=$2 WHERE id=$3',[String(body.printer||'').slice(0,255),body.simulation===true,agent.id]);
    return this.db.transaction(async tx=>{
      await tx.query("UPDATE print_jobs SET status='uncertain',error='Agente não confirmou o resultado',finished_at=NOW() WHERE tenant_id=$1 AND status='claimed' AND claimed_at<NOW()-INTERVAL '5 minutes'",[agent.tenant_id]);
      const [job]=await tx.query(`WITH next AS (SELECT id FROM print_jobs WHERE tenant_id=$1 AND status='pending' AND (agent_id=$2 OR (agent_id IS NULL AND $3)) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
         , claimed AS (UPDATE print_jobs j SET status='claimed',agent_id=$2,claimed_at=NOW() FROM next WHERE j.id=next.id RETURNING j.id,j.payload) SELECT * FROM claimed`,[agent.tenant_id,agent.id,agent.automatic]);
      return job||null;
    });
  }
  async finish(header:string,id:string,status:string,error?:string){
    if(!['spooled','simulated','error','uncertain'].includes(status))throw new BadRequestException('Resultado inválido');
    const a=await this.agent(header);
    const [job]=await this.db.query("WITH finished AS (UPDATE print_jobs SET status=$1,error=$2,finished_at=NOW() WHERE id=$3 AND tenant_id=$4 AND agent_id=$5 AND status='claimed' RETURNING id) SELECT * FROM finished",[status,String(error||'').slice(0,250)||null,id,a.tenant_id,a.id]);
    if(!job)throw new NotFoundException();
    return {ok:true};
  }
  async list(tenant:string){
    const agents=await this.db.query("SELECT id,name,printer,simulation,active,automatic,last_seen, (last_seen>NOW()-INTERVAL '45 seconds') AS online FROM print_agents WHERE tenant_id=$1 ORDER BY created_at DESC",[tenant]);
    const jobs=await this.db.query("SELECT j.id,j.order_id,j.kind,j.status,j.error,j.created_at,j.finished_at,j.payload->>'number' AS number,a.name AS agent FROM print_jobs j LEFT JOIN print_agents a ON a.id=j.agent_id WHERE j.tenant_id=$1 ORDER BY j.created_at DESC LIMIT 100",[tenant]);
    return {agents,jobs};
  }
  async disable(tenant:string,id:string){
    await this.db.query('UPDATE print_agents SET active=false, token_hash=NULL,pairing_hash=NULL WHERE id=$1 AND tenant_id=$2',[id,tenant]);return {ok:true};
  }
  async selectDefault(tenant:string,id:string){
    return this.db.transaction(async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[tenant]);
      const [agent]=await tx.query('SELECT id FROM print_agents WHERE id=$1 AND tenant_id=$2 AND active',[id,tenant]);
      if(!agent)throw new NotFoundException();
      await tx.query('UPDATE print_agents SET automatic=false WHERE tenant_id=$1',[tenant]);
      await tx.query('UPDATE print_agents SET automatic=true WHERE id=$1 AND tenant_id=$2',[id,tenant]);
      return {ok:true};
    });
  }
}
