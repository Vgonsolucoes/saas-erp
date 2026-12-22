import { LaboratoryDisplayController } from './laboratory-display.controller';
import { PrintAgentController } from './print-agent.controller';
import { PrintAgentService } from './print-agent.service';
import { ServiceOrderNotificationsService } from './service-order-notifications.service';
import { ServiceOrderQuoteService } from './service-order-quote.service';
import { ServiceOrderTrackingController } from './service-order-tracking.controller';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ServiceOrder } from './entities/service-order.entity';
import { ServiceOrderStatus } from './entities/service-order-status.entity';
import { ServiceOrderAttachment } from './entities/service-order-attachment.entity';
import { ServiceOrderEvent } from './entities/service-order-event.entity';
import { FiscalConfig } from '../fiscal/entities/fiscal-config.entity';
import { ServiceOrdersService } from './service-orders.service';
import { ServiceOrderPdfService } from './service-order-pdf.service';
import { ServiceOrdersController } from './service-orders.controller';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { PlatformModule } from '../platform/platform.module';
import { User } from '../users/entities/user.entity';

@Module({
  imports: [TypeOrmModule.forFeature([ServiceOrder, ServiceOrderStatus, ServiceOrderAttachment, ServiceOrderEvent, FiscalConfig, User]), WhatsappModule, PlatformModule],
  providers: [PrintAgentService, ServiceOrderNotificationsService, ServiceOrderQuoteService, ServiceOrdersService, ServiceOrderPdfService],
  controllers: [LaboratoryDisplayController, PrintAgentController, ServiceOrdersController, ServiceOrderTrackingController],
  exports: [ServiceOrdersService],
})
export class ServiceOrdersModule {}
