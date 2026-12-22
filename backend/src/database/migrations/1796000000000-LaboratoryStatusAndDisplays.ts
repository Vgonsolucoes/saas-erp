import { MigrationInterface, QueryRunner } from 'typeorm';

export class LaboratoryStatusAndDisplays1796000000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query("UPDATE service_order_statuses SET is_final=false WHERE key IN ('iniciando','cotando_pecas','aguardando_cliente','em_manutencao') AND is_final=true");
    await q.query("UPDATE service_order_statuses SET is_final=true WHERE key IN ('concluida','cancelada') AND is_final=false");
    await q.query(`CREATE TABLE IF NOT EXISTS laboratory_displays (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid,
      name varchar(100), pairing_hash varchar(64) UNIQUE NOT NULL, token_hash varchar(64) UNIQUE NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW(), expires_at timestamptz NOT NULL,
      approved_at timestamptz, revoked_at timestamptz, last_seen timestamptz
    )`);
    await q.query('CREATE INDEX IF NOT EXISTS idx_lab_displays_tenant ON laboratory_displays(tenant_id)');
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE IF EXISTS laboratory_displays');
  }
}
