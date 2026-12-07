import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards, Request, Headers } from '@nestjs/common';
import { SuppliersService } from './suppliers.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { PlanGuard } from '../platform/guards/plan.guard';
import { RequireModule } from '../platform/decorators/require-module.decorator';

@Controller('suppliers')
@UseGuards(JwtAuthGuard, RolesGuard, PlanGuard)
@RequireModule('contas_pagar')
export class SuppliersController {
  constructor(private readonly service: SuppliersService) {}

  // ==================== SUPPLIERS ====================
  @Post()
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  createSupplier(@Body() dto: any) { return this.service.createSupplier(dto); }

  @Get()
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  findAllSuppliers() { return this.service.findAllSuppliers(); }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  findOneSupplier(@Param('id') id: string) { return this.service.findOneSupplier(id); }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  updateSupplier(@Param('id') id: string, @Body() dto: any) { return this.service.updateSupplier(id, dto); }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  removeSupplier(@Param('id') id: string) { return this.service.removeSupplier(id); }
}

@Controller('bills')
@UseGuards(JwtAuthGuard, RolesGuard, PlanGuard)
@RequireModule('contas_pagar')
export class BillsController {
  constructor(private readonly service: SuppliersService) {}

  @Post()
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  createBill(@Body() dto: any, @Request() req: any) { return this.service.createBill(dto, req.user.id); }

  @Get()
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  findAllBills(@Query() query: { status?: string; supplierId?: string; customerId?: string; type?: string; startDate?: string; endDate?: string; category?: string }) { return this.service.findAllBills(query); }

  @Get('alerts')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  getAlerts(@Query('days') days?: string) { return this.service.getAlerts(days ? parseInt(days) : 7); }

  @Get('summary')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  getSummary() { return this.service.getSummary(); }

  @Get('report')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  getReport(@Query('startDate') startDate?: string, @Query('endDate') endDate?: string) { return this.service.getReportBySupplier(startDate, endDate); }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  findOneBill(@Param('id') id: string) { return this.service.findOneBill(id); }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  updateBill(@Param('id') id: string, @Body() dto: any, @Request() req: any) { return this.service.updateBill(id, dto, req.user?.id); }

  @Patch(':id/pay')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  payBill(@Param('id') id: string, @Body() body: any, @Headers('idempotency-key') idempotencyKey?: string) { return this.service.payBill(id, body, idempotencyKey); }

  @Patch(':id/revert-payment')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  revertLastPayment(@Param('id') id: string, @Body('reason') reason: string, @Request() req: any) { return this.service.revertLastPayment(id, reason, req.user.id); }

  @Patch(':id/cancel')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  cancelBill(@Param('id') id: string) { return this.service.cancelBill(id); }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  removeBill(@Param('id') id: string) { return this.service.removeBill(id); }
}
