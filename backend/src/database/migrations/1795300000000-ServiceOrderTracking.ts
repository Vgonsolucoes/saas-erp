import { MigrationInterface, QueryRunner } from 'typeorm';
export class ServiceOrderTracking1795300000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query('ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS tracking_token uuid');
    await q.query('UPDATE service_orders SET tracking_token=gen_random_uuid() WHERE tracking_token IS NULL');
    await q.query('ALTER TABLE service_orders ALTER COLUMN tracking_token SET DEFAULT gen_random_uuid()');
    await q.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_os_tracking_token ON service_orders(tracking_token)');
  }
  async down(q: QueryRunner) {
    await q.query('ALTER TABLE service_orders DROP COLUMN tracking_token');
  }
}
