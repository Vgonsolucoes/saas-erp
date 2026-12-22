const test = require('node:test');
const assert = require('node:assert/strict');
const { ServiceOrderNotificationsService } = require('../dist/modules/service-orders/service-order-notifications.service');

function fixture(authorized = true, phone = '31900000000') {
  const job = { id: 'job-id', order_id: 'os-id', phone:'31900000000', payload:Buffer.from('%PDF-test'),
    mime_type:'application/pdf', filename:'OS-00011-entrada.pdf', message:'Recebemos seu equipamento' };
  let state = 'pending';
  const calls = [];
  const db = {
    async query(sql, args) {
      if (sql.includes("SET status='processing'")) {
        if (state !== 'pending') return [];
        state = 'processing';
        // TypeORM/Postgres UPDATE RETURNING returns [rows, count]; a SELECT returns rows.
        return sql.includes('SELECT * FROM claimed') ? [job] : [[job], 1];
      }
      if (sql.includes('SELECT authorized,whatsapp')) {
        assert.equal(args[0], job.order_id);
        return [{ authorized, whatsapp:phone }];
      }
      if (sql.includes('SET status=$1')) {state=args[0];return [];}
      throw Error('Unexpected SQL: '+sql);
    }
  };
  const whatsapp = {
    shouldNotifyServiceOrders: async () => true,
    sendMedia: async (...args) => {calls.push(args);return true;},
    sendText: async () => {throw Error('Expected PDF');}
  };
  const service = new ServiceOrderNotificationsService(db, null, whatsapp);
  service.simulated = () => false;
  return { service, calls, state:()=>state,job };
}

test('dispatch retrieves the real row and sends PDF once', async () => {
  const {service,calls,state,job}=fixture();
  await service.dispatch(job.id,'tenant-id');
  await service.dispatch(job.id,'tenant-id');
  assert.equal(state(),'sent');
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],job.phone);
  assert.deepEqual(calls[0][1],job.payload);
  assert.equal(calls[0][3],job.filename);
});
test('dispatch refuses revoked consent or changed phone', async () => {
  for (const f of [fixture(false),fixture(true,'31911111111')]) {
    await f.service.dispatch(f.job.id,'tenant-id');
    assert.equal(f.state(),'not_authorized');
    assert.equal(f.calls.length,0);
  }
});
