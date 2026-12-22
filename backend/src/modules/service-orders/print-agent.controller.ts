import { Body, Controller, Get, Headers, Param, Post, UseGuards, Request } from '@nestjs/common';
import { PrintAgentService } from './print-agent.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { PlanGuard } from '../platform/guards/plan.guard';
import { RequireModule } from '../platform/decorators/require-module.decorator';

@Controller('print-agents')
export class PrintAgentController {
  constructor(private svc:PrintAgentService,private tenant:TenantContextService){}
  @Post('pair')
  pair(@Body() body:any){return this.svc.pair(body.code)}
  @Post('poll')
  poll(@Headers('authorization') header:string,@Body() body:any){return this.svc.poll(header,body)}
  @Post('jobs/:id/finish')
  finish(@Headers('authorization') header:string,@Param('id') id:string,@Body() body:any){return this.svc.finish(header,id,body.status,body.error)}
  @Get()
  @UseGuards(JwtAuthGuard,RolesGuard,PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN)
  list(){return this.svc.list(this.tenant.requireTenantId())}
  @Post()
  @UseGuards(JwtAuthGuard,RolesGuard,PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN)
  create(@Body() body:any){return this.svc.createAgent(this.tenant.requireTenantId(),body.name)}
  @Post(':id/disable')
  @UseGuards(JwtAuthGuard,RolesGuard,PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN)
  disable(@Param('id') id:string){return this.svc.disable(this.tenant.requireTenantId(),id)}
  @Post(':id/default')
  @UseGuards(JwtAuthGuard,RolesGuard,PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN)
  selectDefault(@Param('id') id:string){return this.svc.selectDefault(this.tenant.requireTenantId(),id)}
  @Post('orders/:id/reprint')
  @UseGuards(JwtAuthGuard,RolesGuard,PlanGuard)
  @RequireModule('service_orders')
  @Roles(UserRole.ADMIN,UserRole.FINANCEIRO,UserRole.TECNICO)
  reprint(@Param('id') id:string,@Request() req:any){return this.svc.enqueue(id,this.tenant.requireTenantId(),'manual',req.user.id)}
}
