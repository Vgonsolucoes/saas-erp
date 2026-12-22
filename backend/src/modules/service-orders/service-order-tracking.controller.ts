import { ServiceOrderQuoteService } from './service-order-quote.service';
import { Controller, Get, Param, Post, Body, Request, UseGuards, Header, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import * as bwip from 'bwip-js';
import { ServiceOrder } from './entities/service-order.entity';
import { ServiceOrderEvent } from './entities/service-order-event.entity';
import { ServiceOrderStatus } from './entities/service-order-status.entity';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { PlanGuard } from '../platform/guards/plan.guard';
import { RequireModule } from '../platform/decorators/require-module.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { TenantContextService } from '../../common/tenant/tenant-context.service';

export const trackingBase = () => (process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? 'https://erp.vgon.com.br' : 'http://127.0.0.1:5001')).replace(/\/$/, '');
export const trackingQr = (url: string) => bwip.toBuffer({ bcid:'qrcode', text:url, scale:4, paddingwidth:4, paddingheight:4 });
@Controller('service-order-tracking')
export class ServiceOrderTrackingController {
  constructor(
    @InjectRepository(ServiceOrder) private orders: Repository<ServiceOrder>,
    @InjectRepository(ServiceOrderEvent) private events: Repository<ServiceOrderEvent>,
    @InjectRepository(ServiceOrderStatus) private statuses: Repository<ServiceOrderStatus>,
    private quotes: ServiceOrderQuoteService,
    private context: TenantContextService,
  ) {}
  @Get('public/:token')
  @Header('Cache-Control','no-store')
  async public(@Param('token') token: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) throw new NotFoundException();
    const order = await this.orders.createQueryBuilder('o').where('o.tracking_token = :token', {token}).getOne();
    if (!order) throw new NotFoundException();
    const statuses = await this.statuses.find({where:{tenantId:order.tenantId}});
    const label = (key: string) => statuses.find(s=>s.key===key)?.label || key;
    const history = await this.events.find({where:{tenantId:order.tenantId,serviceOrderId:order.id},order:{createdAt:'ASC'}});
    return {number:order.number,equipment:[order.equipment,order.brand,order.model].filter(Boolean).join(' '),
      quote:order.quote || null, openedAt:order.openedAt,status:order.deliveredAt?'Entregue':label(order.statusKey),deadline:order.deadline,
      history:history.filter(e=>['created','status_changed','completed','delivered'].includes(e.type)).map(e=>({date:e.createdAt,label:e.type==='delivered'?'Entregue':label(e.statusKey)}))};
  }
  private async scoped(id: string) {
    const tenantId=this.context.getTenantId();
    if (!tenantId) throw new NotFoundException();
    const order=await this.orders.createQueryBuilder('o').addSelect('o.trackingToken').where('o.id=:id AND o.tenantId=:tenantId',{id,tenantId}).getOne();
    if (!order) throw new NotFoundException();
    return order;
  }
  @Post('public/:token/decision')
  @Header('Cache-Control','no-store')
  decision(@Param('token') token:string,@Body() body:any) {
    return this.quotes.decide(token,Number(body.version),body.decision);
  }
  @Post(':id/quote')
  @UseGuards(JwtAuthGuard, RolesGuard, PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO)
  async quote(@Param('id') id:string,@Request() req:any,@Body() body:any) {
    const order=await this.scoped(id);
    return this.quotes.save(id,order.tenantId,req.user.id,body);
  }
  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard, PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO)
  @Header('Cache-Control','no-store')
  async links(@Param('id') id: string) {
    const order=await this.scoped(id);
    if (!order.trackingToken) {
      await this.orders.update({id,tenantId:order.tenantId},{trackingToken:randomUUID()});
      return this.links(id);
    }
    const internal=trackingBase()+'/service-orders/'+id;
    const customer=trackingBase()+'/acompanhar-os/'+order.trackingToken;
    const qr=async(url:string)=>'data:image/png;base64,'+(await trackingQr(url)).toString('base64');
    return {internal,customer,internalQr:await qr(internal),customerQr:await qr(customer)};
  }
  @Post(':id/rotate')
  @UseGuards(JwtAuthGuard, RolesGuard, PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO)
  async rotate(@Param('id') id:string) {
    const order=await this.scoped(id);
    await this.orders.update({id,tenantId:order.tenantId},{trackingToken:randomUUID()});
    return this.links(id);
  }
}
