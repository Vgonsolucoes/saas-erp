import { MigrationInterface, QueryRunner } from 'typeorm';
export class ServiceOrderSale1795700000000 implements MigrationInterface {
  async up(q:QueryRunner) {
    await q.query('ALTER TABLE sales ADD COLUMN IF NOT EXISTS service_order_id uuid REFERENCES service_orders(id) ON DELETE RESTRICT');
    await q.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_sale_service_order ON sales(service_order_id) WHERE service_order_id IS NOT NULL');
  }
  async down(q:QueryRunner) {await q.query('ALTER TABLE sales DROP COLUMN service_order_id');}
}
