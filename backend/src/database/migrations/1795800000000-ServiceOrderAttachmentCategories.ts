import { MigrationInterface, QueryRunner } from 'typeorm';
export class ServiceOrderAttachmentCategories1795800000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query('ALTER TABLE service_order_attachments DROP CONSTRAINT IF EXISTS "CHK_service_order_attachment_type"');
    await q.query(`ALTER TABLE service_order_attachments ADD CONSTRAINT "CHK_service_order_attachment_type" CHECK (type IN ('foto_antes','foto_depois','foto_avaria','foto_acessorios','foto_etiqueta','documento','geral'))`);
  }
  async down(q: QueryRunner) {
    await q.query('ALTER TABLE service_order_attachments DROP CONSTRAINT IF EXISTS "CHK_service_order_attachment_type"');
  }
}
