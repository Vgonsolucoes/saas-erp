import { MigrationInterface, QueryRunner } from 'typeorm';
export class ServiceOrderQuote1795400000000 implements MigrationInterface {
  async up(q: QueryRunner) { await q.query('ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS quote jsonb'); }
  async down(q: QueryRunner) { await q.query('ALTER TABLE service_orders DROP COLUMN quote'); }
}
