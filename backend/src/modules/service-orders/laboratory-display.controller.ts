import { BadRequestException, Body, Controller, Get, Header, Headers, NotFoundException, Param, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { PlanGuard } from '../platform/guards/plan.guard';
import { RequireModule } from '../platform/decorators/require-module.decorator';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { TenantsService } from '../platform/tenants.service';
import { ServiceOrdersService } from './service-orders.service';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');

@Controller('laboratory-displays')
export class LaboratoryDisplayController {
  constructor(private db:DataSource,private context:TenantContextService,private tenants:TenantsService,private orders:ServiceOrdersService){}
  @Post('request')
  @Header('Cache-Control','no-store')
  async requestPairing(){
    const code=randomBytes(5).toString('hex').toUpperCase();
    const token=randomBytes(32).toString('hex');
    const [display]=await this.db.query("INSERT INTO laboratory_displays(pairing_hash,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '10 minutes') RETURNING expires_at",[hash(code),hash(token)]);
    return {code,token,expiresAt:display.expires_at};
  }

  @Get('board')
  @Header('Cache-Control','no-store')
  async board(@Headers('authorization') header:string){
    const token=String(header||'').replace(/^Bearer /,'');
    if(!/^[0-9a-f]{64}$/.test(token))throw new UnauthorizedException();
    const [display]=await this.db.query('SELECT id,tenant_id,expires_at,approved_at,revoked_at FROM laboratory_displays WHERE token_hash=$1',[hash(token)]);
    if(!display||display.revoked_at)throw new UnauthorizedException('Painel revogado');
    if(!display.approved_at){
      if(new Date(display.expires_at)<=new Date())throw new UnauthorizedException('Código expirado');
      return {state:'pending',expiresAt:display.expires_at};
    }
    if(!display.tenant_id)throw new UnauthorizedException();
    return this.context.run(display.tenant_id,async()=>{
      const [status,modules]=await Promise.all([this.tenants.getTenantStatus(display.tenant_id),this.tenants.getEnabledModules(display.tenant_id)]);
      if(status!=='ativo'||!modules.includes('service_orders'))throw new UnauthorizedException('Painel indisponível');
      const board=await this.orders.laboratory(true);
      await this.db.query('UPDATE laboratory_displays SET last_seen=NOW() WHERE id=$1 AND tenant_id=$2',[display.id,display.tenant_id]);
      return {state:'active',board};
    });
  }

  @Get()
  @UseGuards(JwtAuthGuard,RolesGuard,PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN)
  list(){
    return this.db.query("SELECT id,name,approved_at,last_seen,(last_seen>NOW()-INTERVAL '45 seconds') AS online,revoked_at FROM laboratory_displays WHERE tenant_id=$1 ORDER BY approved_at DESC",[this.context.requireTenantId()]);
  }
  @Post('approve')
  @UseGuards(JwtAuthGuard,RolesGuard,PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN)
  async approve(@Body() body:any){
    const code=String(body.code||'').trim().replace(/-/g,'').toUpperCase();
    const name=String(body.name||'').trim().slice(0,100);
    if(!/^[0-9A-F]{10}$/.test(code)||!name)throw new BadRequestException('Informe o código da TV e um nome');
    const [display]=await this.db.query(`WITH paired AS (UPDATE laboratory_displays
      SET tenant_id=$1,name=$2,approved_at=NOW()
      WHERE pairing_hash=$3 AND tenant_id IS NULL AND approved_at IS NULL AND revoked_at IS NULL AND expires_at>NOW()
      RETURNING id) SELECT * FROM paired`,[this.context.requireTenantId(),name,hash(code)]);
    if(!display)throw new NotFoundException('Código inválido, já usado ou expirado');
    return {ok:true};
  }
  @Post(':id/revoke')
  @UseGuards(JwtAuthGuard,RolesGuard,PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN)
  async revoke(@Param('id') id:string){
    await this.db.query('UPDATE laboratory_displays SET revoked_at=NOW() WHERE id=$1 AND tenant_id=$2 AND revoked_at IS NULL',[id,this.context.requireTenantId()]);
    return {ok:true};
  }
}
