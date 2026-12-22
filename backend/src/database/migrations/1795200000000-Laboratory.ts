import { MigrationInterface, QueryRunner } from 'typeorm';

export class Laboratory1795200000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE service_orders
      ADD COLUMN IF NOT EXISTS whatsapp varchar(13),
      ADD COLUMN IF NOT EXISTS authorized boolean,
      ADD COLUMN IF NOT EXISTS damage text,
      ADD COLUMN IF NOT EXISTS urgent boolean,
      ADD COLUMN IF NOT EXISTS deadline timestamp,
      ADD COLUMN IF NOT EXISTS delivered_at timestamp,
      ADD COLUMN IF NOT EXISTS stage_at timestamp`);
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE service_orders
      DROP COLUMN IF EXISTS whatsapp,
      DROP COLUMN IF EXISTS authorized,
      DROP COLUMN IF EXISTS damage,
      DROP COLUMN IF EXISTS urgent,
      DROP COLUMN IF EXISTS deadline,
      DROP COLUMN IF EXISTS delivered_at,
      DROP COLUMN IF EXISTS stage_at`);
  }
}
