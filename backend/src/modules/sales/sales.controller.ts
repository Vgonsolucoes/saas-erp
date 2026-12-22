import { BadRequestException, Controller, Get, Post, Body, Patch, Param, Query, Delete, UseGuards, Request, UseInterceptors, UploadedFile, Res, Headers } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { Response } from 'express';
import { createReadStream, existsSync, mkdirSync } from 'fs';
import { extname, join, resolve, sep } from 'path';
import { SalesService } from './sales.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { PlanGuard } from '../platform/guards/plan.guard';
import { RequireModule } from '../platform/decorators/require-module.decorator';

const salesUploadDir = join(process.cwd(), 'uploads', 'sales');
if (!existsSync(salesUploadDir)) mkdirSync(salesUploadDir, { recursive: true });

@Controller('sales')
@UseGuards(JwtAuthGuard, RolesGuard, PlanGuard)
@RequireModule('sales')
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @Post()
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO)
  create(@Body() createSaleDto: any, @Request() req: any) {
    return this.salesService.create({ ...createSaleDto, technicianId: createSaleDto.technicianId || req.user.id }, req.user.id);
  }

  @Post('from-service-order/:id')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO)
  fromServiceOrder(@Param('id') id:string,@Body() body:any,@Request() req:any) {
    return this.salesService.create(body,req.user.id,{orderId:id,role:req.user.role});
  }

  @Get()
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO)
  findAll(@Query('page') page: string | undefined, @Query('limit') limit: string | undefined, @Request() req: any) {
    return this.salesService.findAll(page ? Number(page) : undefined, limit ? Number(limit) : undefined, req.user.id, req.user.role);
  }

  @Get('last-price/:type/:itemId')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO)
  getLastPrice(@Param('type') type: string, @Param('itemId') itemId: string) {
    return this.salesService.getLastSalePrice(type as 'product' | 'service', itemId);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO)
  findOne(@Param('id') id: string, @Request() req: any) {
    return this.salesService.findOne(id, req.user.id, req.user.role);
  }

  @Patch(':id/approve')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  approve(@Param('id') id: string, @Request() req: any) {
    return this.salesService.approve(id, req.user.id);
  }

  @Patch(':id/boleto-emitido')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  markBoletoEmitido(@Param('id') id: string, @Request() req: any) {
    return this.salesService.markBoletoEmitido(id, req.user.id);
  }

  @Patch(':id/mark-paid')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  markPaid(@Param('id') id: string, @Request() req: any, @Body() body: { paymentMethod: string; paidAt: string; bankAccountId?: string }, @Headers('idempotency-key') key?: string) {
    return this.salesService.markPaid(id, req.user.id, body, key);
  }

  @Patch(':id/finalize')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  finalize(@Param('id') id: string) {
    return this.salesService.finalize(id);
  }

  @Patch(':id/cancel')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  cancel(@Param('id') id: string, @Request() req: any) {
    return this.salesService.cancel(id, req.user.id);
  }

  @Post(':id/send-documents')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  sendDocuments(@Param('id') id: string, @Body() body: any, @Request() req: any) {
    return this.salesService.resendDocuments(id, body?.body, req.user.id);
  }

  @Post(':id/send-whatsapp')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  sendDocumentsWhatsapp(@Param('id') id: string, @Body() body: any, @Request() req: any) {
    return this.salesService.resendDocumentsWhatsapp(id, body?.phone, req.user.id);
  }

  @Patch(':id/approve-commercial')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  approveCommercial(@Param('id') id: string, @Request() req: any) {
    return this.salesService.approveCommercial(id, req.user.id);
  }

  @Patch(':id/approve-financial')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  approveFinancial(@Param('id') id: string, @Request() req: any) {
    return this.salesService.approveFinancial(id, req.user.id);
  }

  @Patch(':id/approve-discount')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  approveDiscount(@Param('id') id: string, @Body() body: any, @Request() req: any) {
    return this.salesService.approveDiscount(id, Number(body.discountAmount || 0), req.user.id, body.reason);
  }

  @Post(':id/attachments')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  @UseInterceptors(FileInterceptor('file', {
    storage: diskStorage({
      destination: salesUploadDir,
      filename: (req, file, cb) => {
        const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
        cb(null, unique + extname(file.originalname));
      },
    }),
    limits: { fileSize: 20 * 1024 * 1024 },
  }))
  addAttachment(@Param('id') id: string, @Body() body: any, @UploadedFile() file: any, @Request() req: any) {
    // storagePath NUNCA pode vir do corpo da requisição - antes, sem arquivo enviado, o body
    // inteiro (incluindo um storagePath arbitrário escolhido pelo cliente) virava o anexo, e o
    // download servia qualquer caminho do servidor (ex: .env, chave do certificado) pra quem
    // tivesse papel ADMIN/FINANCEIRO. Só o multer decide o caminho real (file.path).
    if (!file) throw new BadRequestException('Envie um arquivo para anexar');
    const payload = {
      filename: file.originalname,
      type: body.type || 'outro',
      mimeType: file.mimetype,
      storagePath: file.path,
    };
    return this.salesService.addAttachment(id, payload, req.user.id);
  }

  @Get(':id/attachments/:attachmentId/download')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  async downloadAttachment(@Param('id') id: string, @Param('attachmentId') attachmentId: string, @Res() res: Response) {
    const attachment = await this.salesService.getAttachment(id, attachmentId);
    // Defesa extra: mesmo com addAttachment agora só aceitando caminho gerado pelo multer,
    // recusa servir qualquer anexo cujo storagePath (dados antigos, ou qualquer outro caminho de
    // escrita futuro) não esteja de fato dentro da pasta de uploads de vendas.
    const resolvedPath = resolve(attachment.storagePath);
    if (!resolvedPath.startsWith(salesUploadDir + sep) || !existsSync(resolvedPath)) {
      return res.status(404).json({ message: 'Arquivo não encontrado' });
    }
    res.setHeader('Content-Type', attachment.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${attachment.filename}"`);
    createReadStream(resolvedPath).pipe(res);
  }

  @Get(':id/events')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO, UserRole.TECNICO)
  getEvents(@Param('id') id: string, @Request() req: any) {
    return this.salesService.getEvents(id, req.user.id, req.user.role);
  }

  @Post(':id/replace')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  replace(@Param('id') id: string, @Body() changes: any, @Request() req: any) {
    return this.salesService.replaceIssuedSale();
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN, UserRole.FINANCEIRO)
  update(@Param('id') id: string, @Body() updateSaleDto: any, @Request() req: any) {
    return this.salesService.update(id, updateSaleDto, req.user.id, req.user.role);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  remove(@Param('id') id: string, @Request() req: any) {
    return this.salesService.remove(id, req.user.id);
  }
}
