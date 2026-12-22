import { MigrationInterface, QueryRunner } from 'typeorm';
export class PrintAgent1795600000000 implements MigrationInterface {
  async up(q:QueryRunner) {
    await q.query(`CREATE TABLE IF NOT EXISTS print_agents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,name varchar(100) NOT NULL,
      pairing_hash varchar(64),pairing_expires timestamptz,token_hash varchar(64) UNIQUE,
      printer varchar(255),simulation boolean NOT NULL DEFAULT false,active boolean NOT NULL DEFAULT true,
      automatic boolean NOT NULL DEFAULT true,last_seen timestamptz,created_at timestamptz DEFAULT NOW()
    )`);
    await q.query(`CREATE TABLE IF NOT EXISTS print_jobs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,
      order_id uuid REFERENCES service_orders(id) ON DELETE CASCADE,kind varchar(30) NOT NULL,
      agent_id uuid REFERENCES print_agents(id),status varchar(30) NOT NULL DEFAULT 'pending',
      payload jsonb NOT NULL,requested_by uuid,created_at timestamptz DEFAULT NOW(),claimed_at timestamptz,finished_at timestamptz,error text
    )`);
    await q.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_print_auto_os ON print_jobs(order_id) WHERE kind='automatic'");
    await q.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_print_default_agent ON print_agents(tenant_id) WHERE automatic AND active");
  }
  async down(q:QueryRunner) {await q.query('DROP TABLE print_jobs');await q.query('DROP TABLE print_agents');}
}
