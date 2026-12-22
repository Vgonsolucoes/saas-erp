import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class ServiceOrderQuoteService {
  constructor(private db:DataSource) {}
  async save(id:string,tenantId:string,actor:string,body:any) {
    const clean=(v:unknown,max:number)=>String(v??'').trim().slice(0,max);
    const diagnosis=clean(body.diagnosis,4000);
    if(!diagnosis || !Array.isArray(body.items) || !body.items.length || body.items.length>100) throw new BadRequestException('Informe diagnóstico e itens do orçamento');
    const items=body.items.map((item:any)=>{
      const name=clean(item.name,200), kind=item.kind==='service'?'service':'product';
      const quantity=Number(item.quantity), price=Number(item.price);
      if(!name || !Number.isInteger(quantity)||quantity<1||quantity>10000||!Number.isFinite(price)||price<0||price>10000000) throw new BadRequestException('Item inválido');
      return {name,kind,quantity,price:Math.round(price*100)/100,catalogId:clean(item.catalogId,80)||null};
    });
    const subtotal=items.reduce((acc:number,item:any)=>acc+Math.round(item.price*100)*item.quantity,0);
    const discount=Math.round(Number(body.discount||0)*100);
    if(!Number.isSafeInteger(discount)||discount<0||discount>subtotal||subtotal>9999999999)throw new BadRequestException('Desconto ou total inválido');
    const term=clean(body.term,120), warranty=clean(body.warranty,120);
    const validUntil=clean(body.validUntil,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)||!Number.isFinite(Date.parse(validUntil))||validUntil<new Date().toISOString().slice(0,10))throw new BadRequestException('Informe validade a partir de hoje');
    return this.db.transaction(async tx=>{
      const [order]=await tx.query('SELECT quote,status_key FROM service_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[id,tenantId]);
      if(!order)throw new NotFoundException();
      if(['concluida','cancelada'].includes(order.status_key))throw new ConflictException('OS encerrada');
      if(order.quote?.status==='approved')throw new ConflictException('Orçamento aprovado. Registre a revisão antes de alterar valores.');
      const version=(order.quote?.version||0)+1;
      const quote={version,status:'pending',diagnosis,items,discount:discount/100,total:(subtotal-discount)/100,term,warranty,validUntil,createdAt:new Date().toISOString()};
      await tx.query("UPDATE service_orders SET quote=$1,diagnosis=$2,status_key='aguardando_cliente',stage_at=NOW(),updated_at=NOW() WHERE id=$3 AND tenant_id=$4",[JSON.stringify(quote),diagnosis,id,tenantId]);
      await tx.query("INSERT INTO service_order_events(service_order_id,tenant_id,type,status_key,description,metadata,created_by) VALUES($1,$2,'quote_created','aguardando_cliente',$3,$4,$5)",[id,tenantId,'Orçamento versão '+version,JSON.stringify(quote),actor]);
      return quote;
    });
  }
  async decide(token:string,version:number,decision:string) {
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token))throw new NotFoundException();
    if(!['approved','rejected'].includes(decision)||!Number.isInteger(version))throw new BadRequestException('Decisão inválida');
    return this.db.transaction(async tx=>{
      const [order]=await tx.query('SELECT id,tenant_id,quote,status_key FROM service_orders WHERE tracking_token=$1 FOR UPDATE',[token]);
      if(!order)throw new NotFoundException();
      const quote=order.quote;
      if(!quote||quote.version!==version||quote.status!=='pending'||order.status_key!=='aguardando_cliente'||quote.validUntil<new Date().toISOString().slice(0,10))throw new ConflictException('Orçamento alterado, vencido ou já respondido. Atualize a página.');
      const updated={...quote,status:decision,decidedAt:new Date().toISOString()};
      const status=decision==='approved'?'em_manutencao':'aguardando_cliente';
      await tx.query('UPDATE service_orders SET quote=$1,status_key=$2,stage_at=NOW(),updated_at=NOW() WHERE id=$3 AND tenant_id=$4',[JSON.stringify(updated),status,order.id,order.tenant_id]);
      await tx.query("INSERT INTO service_order_events(service_order_id,tenant_id,type,status_key,description,metadata) VALUES($1,$2,'quote_decided',$3,$4,$5)",[order.id,order.tenant_id,status,decision==='approved'?'Orçamento aprovado pelo cliente':'Orçamento recusado pelo cliente',JSON.stringify(updated)]);
      return updated;
    });
  }
}
