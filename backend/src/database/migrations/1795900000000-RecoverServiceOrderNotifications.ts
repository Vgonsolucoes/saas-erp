import { MigrationInterface, QueryRunner } from 'typeorm';

export class RecoverServiceOrderNotifications1795900000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    // The previous dispatcher incorrectly interpreted the UPDATE RETURNING result.
    // It marked claimed jobs as unauthorized before contacting WhatsApp. Recover
    // only attempted jobs with current authorization, the same destination and
    // a stage that is still applicable. Sent and uncertain jobs are untouched.
    await q.query(`UPDATE service_order_notifications n
      SET status='pending',error=NULL,updated_at=NOW()
      FROM service_orders o
      WHERE o.id=n.order_id AND o.tenant_id=n.tenant_id
        AND n.status='not_authorized' AND n.updated_at>n.created_at
        AND o.authorized IS TRUE AND o.whatsapp=n.phone AND n.phone<>''
        AND (
          (n.stage='entrada' AND o.status_key='iniciando')
          OR (n.stage='orcamento' AND o.status_key='aguardando_cliente' AND o.quote->>'status'='pending'
              AND o.quote->>'version'=n.version::text)
          OR (n.stage='aprovacao' AND o.status_key='em_manutencao' AND o.quote->>'status'='approved'
              AND o.quote->>'version'=n.version::text)
          OR (n.stage='conclusao' AND o.status_key='concluida' AND o.completed_at IS NOT NULL)
        )`);
  }
  async down() {
    // Do not revert outbox states after delivery.
  }
}
