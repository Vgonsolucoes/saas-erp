import { ServiceOrderNotificationsService } from './service-order-notifications.service';
import { TenantContextService } from '../../common/tenant/tenant-context.service';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { Response } from 'express';
import { createReadStream, existsSync, mkdirSync } from 'fs';
import { extname, join } from 'path';
import { ServiceOrdersService } from './service-orders.service';
import { ServiceOrderPdfService } from './service-order-pdf.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { PlanGuard } from '../platform/guards/plan.guard';
import { RequireModule } from '../platform/decorators/require-module.decorator';

const internalRoles = [UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO];
const uploadDir = join(process.cwd(), 'uploads', 'service-orders');
if (!existsSync(uploadDir)) mkdirSync(uploadDir, { recursive: true });

@Controller('service-orders')
@UseGuards(JwtAuthGuard, RolesGuard, PlanGuard)
@RequireModule('service_orders')
export class ServiceOrdersController {
  constructor(
    private readonly service: ServiceOrdersService,
    private readonly notifications: ServiceOrderNotificationsService,
    private readonly tenant: TenantContextService,
    private readonly pdfService: ServiceOrderPdfService,
  ) {}

  @Get('technicians')
  @Roles(...internalRoles)
  listTechnicians() {
    return this.service.findTechnicians();
  }

  @Get('statuses')
  @Roles(...internalRoles)
  listStatuses(@Query('all') all?: string) {
    return this.service.findAllStatuses(all === 'true');
  }

  @Post('statuses')
  @Roles(UserRole.ADMIN)
  createStatus(@Body() body: any) {
    return this.service.createStatus(body);
  }

  @Patch('statuses/:id')
  @Roles(UserRole.ADMIN)
  updateStatus(@Param('id') id: string, @Body() body: any) {
    return this.service.updateStatus(id, body);
  }

  @Delete('statuses/:id')
  @Roles(UserRole.ADMIN)
  removeStatus(@Param('id') id: string) {
    return this.service.removeStatus(id);
  }

  @Get()
  @Roles(...internalRoles)
  findAll(
    @Query('status') status?: string,
    @Query('customerId') customerId?: string,
    @Query('technicianId') technicianId?: string,
    @Query('search') search?: string,
  ) {
    return this.service.findAll({ status, customerId, technicianId, search });
  }

  @Get('laboratory')
  @Roles(...internalRoles)
  laboratory(@Query('tv') tv?: string) {
    return this.service.laboratory(tv === 'true');
  }

  @Get(':id')
  @Roles(...internalRoles)
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Get(':id/events')
  @Roles(...internalRoles)
  getEvents(@Param('id') id: string) {
    return this.service.getEvents(id);
  }

  @Post()
  @Roles(...internalRoles)
  create(@Body() body: any, @Request() req: any) {
    return this.service.create(body, req.user.id);
  }

  @Patch(':id')
  @Roles(...internalRoles)
  update(@Param('id') id: string, @Body() body: any, @Request() req: any) {
    return this.service.update(id, body, req.user.id);
  }

  @Patch(':id/conclude')
  @Roles(...internalRoles)
  conclude(@Param('id') id: string, @Body() body: any, @Request() req: any) {
    return this.service.conclude(id, body, req.user.id);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  @Post(':id/attachments')
  @Roles(...internalRoles)
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      storage: diskStorage({
        destination: uploadDir,
        filename: (_req, file, cb) => {
          const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
          cb(null, unique + extname(file.originalname));
        },
      }),
      limits: { fileSize: 20 * 1024 * 1024 },
    }),
  )
  addAttachments(
    @Param('id') id: string,
    @UploadedFiles() files: any[],
    @Body('type') type: string,
    @Request() req: any,
  ) {
    if (!files?.length) throw new BadRequestException('Envie ao menos um arquivo');
    return this.service.addAttachments(id, files, type || 'geral', req.user.id);
  }

  @Get(':id/attachments/:attachmentId/inline')
  @Roles(...internalRoles)
  async viewAttachment(@Param('id') id: string, @Param('attachmentId') attachmentId: string, @Res() res: Response) {
    const attachment = await this.service.getAttachment(id, attachmentId);
    if (!existsSync(attachment.storagePath)) {
      return res.status(404).json({ message: 'Arquivo não encontrado' });
    }
    res.setHeader('Content-Type', attachment.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${attachment.filename}"`);
    createReadStream(attachment.storagePath).pipe(res);
  }

  @Delete(':id/attachments/:attachmentId')
  @Roles(...internalRoles)
  removeAttachment(@Param('id') id: string, @Param('attachmentId') attachmentId: string, @Request() req: any) {
    return this.service.removeAttachment(id, attachmentId, req.user.id);
  }

  @Post(':id/notifications/entry')
  @Roles(...internalRoles)
  entry(@Param('id') id:string) {
    return this.notifications.enqueue(id,this.tenant.requireTenantId(),'entrada');
  }
  @Post(':id/notifications/quote')
  @Roles(...internalRoles)
  async quoteNotification(@Param('id') id:string) {
    const order=await this.service.findOne(id);
    if(!order.quote)throw new BadRequestException('Orçamento não encontrado');
    return this.notifications.enqueue(id,this.tenant.requireTenantId(),'orcamento',order.quote.version);
  }
  @Post(':id/notifications/completion')
  @Roles(...internalRoles)
  completionNotification(@Param('id') id:string) {
    return this.notifications.enqueue(id,this.tenant.requireTenantId(),'conclusao');
  }
  @Get(':id/notifications')
  @Roles(...internalRoles)
  notificationsList(@Param('id') id:string) {
    return this.notifications.list(id,this.tenant.requireTenantId());
  }
  @Get(':id/notifications/:job/pdf')
  @Roles(...internalRoles)
  async notificationPdf(@Param('id') id:string,@Param('job') job:string,@Res() res:Response) {
    const doc=await this.notifications.document(id,job,this.tenant.requireTenantId());
    res.type('application/pdf').setHeader('Content-Disposition','inline; filename="'+doc.filename+'"');
    res.send(doc.payload);
  }
  @Post(':id/notifications/:job/retry')
  @Roles(...internalRoles)
  async retry(@Param('id') id:string,@Param('job') job:string) {
    const tenantId=this.tenant.requireTenantId();
    const jobs=await this.notifications.list(id,tenantId);
    if(!jobs.some((j:any)=>j.id===job))throw new BadRequestException('Notificação não encontrada');
    await this.notifications.dispatch(job,tenantId);
    return {ok:true};
  }
  @Get(':id/pdf')
  @Roles(...internalRoles)
  async downloadPdf(@Param('id') id: string, @Query('download') download: string, @Res() res: Response) {
    const buffer = await this.pdfService.generate(id);
    const disposition = download === '1' || download === 'true' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="ordem-servico-${id}.pdf"`);
    res.send(buffer);
  }
}
