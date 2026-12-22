import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ServiceOrderPdfService } from './service-order-pdf.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { runInTenant } from '../../common/tenant/tenant-context.service';
import { trackingBase } from './tracking-links';

@Injectable()
export class ServiceOrderNotificationsService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private scanning=false;
  onModuleInit(){this.timer=setInterval(()=>void this.scan(),30000);}
  onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
  private async scan(){
    if(this.scanning)return;
    this.scanning=true;
    try {
      await this.db.query("UPDATE service_order_notifications SET status='uncertain',error='Processamento interrompido',updated_at=NOW() WHERE status='processing' AND updated_at < NOW()-INTERVAL '15 minutes'");
      const jobs=await this.db.query("SELECT id,tenant_id FROM service_order_notifications WHERE status='pending' ORDER BY created_at LIMIT 20");
      for(const job of jobs)await this.dispatch(job.id,job.tenant_id);
    } catch {this.logger.warn('Falha ao consultar fila de notificações de OS');}
    finally {this.scanning=false;}
  }
  private logger=new Logger(ServiceOrderNotificationsService.name);
  constructor(private db:DataSource,private pdf:ServiceOrderPdfService,private whatsapp:WhatsappService) {}
  private simulated() { return process.env.NODE_ENV !== 'production' || process.env.OS_WHATSAPP_SIMULATE === 'true'; }
  async enqueue(id:string,tenantId:string,stage:'entrada'|'orcamento'|'conclusao'|'aprovacao',version=1) {
    return runInTenant(tenantId,async()=>{
      const existing=await this.db.query('SELECT id FROM service_order_notifications WHERE order_id=$1 AND tenant_id=$2 AND stage=$3 AND version=$4',[id,tenantId,stage,version]);
      if(existing.length)return existing[0];
      const [order]=await this.db.query('SELECT * FROM service_orders WHERE id=$1 AND tenant_id=$2',[id,tenantId]);
      if(!order)throw new NotFoundException();
      if(stage==='entrada') {
        const [photo]=await this.db.query("SELECT id FROM service_order_attachments WHERE service_order_id=$1 AND tenant_id=$2 AND type='foto_antes' LIMIT 1",[id,tenantId]);
        if(!photo)throw new BadRequestException('Anexe a foto da entrada antes de enviar o comprovante');
        if(order.status_key!=='iniciando')throw new BadRequestException('A entrada só pode ser enviada na etapa inicial');
      }
      if(stage==='orcamento' && (!order.quote||order.quote.version!==version))throw new BadRequestException('Orçamento alterado');
      if(stage==='conclusao' && !order.completed_at)throw new BadRequestException('Conclua a manutenção');
      const number=String(order.number).padStart(5,'0');
      const equipment=[order.equipment,order.brand,order.model].filter(Boolean).join(' ');
      const link=trackingBase()+'/acompanhar-os/'+order.tracking_token;
      const money=(v:number)=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
      const q=order.quote;
      const messages={
        entrada:'Olá! Recebemos seu equipamento.\n*OS #'+number+'* · '+equipment+'\nEm avaliação. Segue o comprovante de entrada com as fotos da vistoria.',
        orcamento:'*Orçamento OS #'+number+'* · '+equipment+'\nDiagnóstico: '+(q?.diagnosis||'')+'\n'+(q?.items||[]).map((i:any)=>i.quantity+' × '+i.name+' — '+money(i.quantity*i.price)).join('\n')+'\nDesconto: '+money(q?.discount)+'\n*Total: '+money(q?.total)+'*\nPrazo: '+(q?.term||'A combinar')+'\nValidade: '+(q?.validUntil||'')+'\nAprove ou recuse pelo link.',
        conclusao:'✅ *OS #'+number+' concluída!* · '+equipment+'\nSeu equipamento está pronto para retirada ou entrega.\nValor final: '+money(order.total_cost)+'\nSegue o relatório da manutenção.',
        aprovacao:'✅ Orçamento da OS #'+number+' aprovado. Iniciaremos a manutenção e avisaremos quando estiver pronta.'
      };
      const message=messages[stage]+'\nAcompanhe: '+link;
      const filename=stage==='aprovacao'?null:'OS-'+number+'-'+stage+(stage==='orcamento'?'-v'+version:'')+'.pdf';
      const payload=filename?await this.pdf.generate(id,stage):null;
      const status=order.authorized===true&&order.whatsapp?'pending':'not_authorized';
      const [job]=await this.db.query(`INSERT INTO service_order_notifications(tenant_id,order_id,stage,version,phone,message,filename,mime_type,payload,status)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(order_id,stage,version) DO NOTHING RETURNING id`,
        [tenantId,id,stage,version,order.whatsapp||'',message,filename,filename?'application/pdf':null,payload,status]);
      if(job&&status==='pending')void this.dispatch(job.id,tenantId).catch(e=>this.logger.warn('Falha ao processar notificação da OS '+id));
      return job||{id:null};
    });
  }
  async list(id:string,tenantId:string) {
    return this.db.query('SELECT id,stage,version,phone,message,filename,status,error,created_at,updated_at FROM service_order_notifications WHERE order_id=$1 AND tenant_id=$2 ORDER BY created_at DESC',[id,tenantId]);
  }
  async document(id:string,jobId:string,tenantId:string) {
    const [job]=await this.db.query('SELECT filename,payload FROM service_order_notifications WHERE order_id=$1 AND id=$2 AND tenant_id=$3',[id,jobId,tenantId]);
    if(!job?.payload)throw new NotFoundException();
    return job;
  }
  async dispatch(jobId:string,tenantId:string) {
    return runInTenant(tenantId,async()=>{
      // PostgreSQL's TypeORM raw UPDATE result is [rows, rowCount]. End with SELECT
      // so callers always receive the actual notification row.
      const [job] = await this.db.query(`WITH claimed AS (
        UPDATE service_order_notifications SET status='processing',updated_at=NOW()
        WHERE id=$1 AND tenant_id=$2 AND status IN ('pending','disabled') RETURNING *
      ) SELECT * FROM claimed`, [jobId,tenantId]);
      if(!job)return;
      let status='simulated',error=null;
      try {
        if(!this.simulated()) {
          const [order]=await this.db.query('SELECT authorized,whatsapp FROM service_orders WHERE id=$1 AND tenant_id=$2',[job.order_id,tenantId]);
          if(!order?.authorized||order.whatsapp!==job.phone)status='not_authorized';
          else if(!await this.whatsapp.shouldNotifyServiceOrders())status='disabled';
          else {
            if(job.payload)await this.whatsapp.sendMedia(job.phone,job.payload,job.mime_type,job.filename,job.message,{relatedEntity:'service_order',relatedId:job.order_id});
            else await this.whatsapp.sendText(job.phone,job.message,{relatedEntity:'service_order',relatedId:job.order_id});
            status='sent';
          }
        }
      }catch(e){status='uncertain';error='Falha na comunicação com o WhatsApp; confirme o resultado antes de repetir.';}
      await this.db.query('UPDATE service_order_notifications SET status=$1,error=$2,updated_at=NOW() WHERE id=$3 AND tenant_id=$4',[status,error,jobId,tenantId]);
    });
  }
}
