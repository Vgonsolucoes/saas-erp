import { MigrationInterface, QueryRunner } from 'typeorm';
export class ServiceOrderNotifications1795500000000 implements MigrationInterface {
  async up(q:QueryRunner) {
    await q.query(`CREATE TABLE IF NOT EXISTS service_order_notifications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
      order_id uuid NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
      stage varchar(40) NOT NULL, version int NOT NULL DEFAULT 1,
      phone varchar(30) NOT NULL, message text NOT NULL, filename varchar(255),
      mime_type varchar(80), payload bytea, status varchar(30) NOT NULL DEFAULT 'pending',
      error text, created_at timestamptz NOT NULL DEFAULT NOW(), updated_at timestamptz NOT NULL DEFAULT NOW(),
      UNIQUE(order_id,stage,version)
    )`);
  }
  async down(q:QueryRunner) { await q.query('DROP TABLE service_order_notifications'); }
}
