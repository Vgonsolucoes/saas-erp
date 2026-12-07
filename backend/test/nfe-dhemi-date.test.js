// NF-e/NFC-e: dhEmi/dhEvento saem com uma pequena margem para trás (relógio do servidor
// adiantado gera rejeição na SEFAZ) e o AAMM da chave de acesso acompanha o mesmo horário.
const test = require('node:test');
const assert = require('node:assert/strict');
const { NfeService } = require('../dist/modules/fiscal/services/nfe.service');

const service = Object.create(NfeService.prototype);
const config = { ufCode: '31', cnpj: '12345678000100' };

function withClock(iso, fn) {
  const realNow = Date.now;
  Date.now = () => new Date(iso).getTime();
  try { return fn(); } finally { Date.now = realNow; }
}

test('dhEmi e dhEvento saem 60s antes do relógio, em horário de Brasília', () => {
  withClock('2026-12-07T15:00:00Z', () => {
    assert.equal(service.brasiliaDateTime(), '2026-12-07T11:59:00-03:00');
    assert.equal(service.eventDate(), '2026-12-07T11:59:00-03:00');
  });
});

test('margem configurável por NFE_DHEMI_MARGIN_SECONDS', () => {
  process.env.NFE_DHEMI_MARGIN_SECONDS = '240';
  try {
    withClock('2026-12-07T15:00:00Z', () => assert.equal(service.brasiliaDateTime(), '2026-12-07T11:56:00-03:00'));
  } finally { delete process.env.NFE_DHEMI_MARGIN_SECONDS; }
});

test('AAMM da chave usa horário de Brasília, não o fuso do servidor', () => {
  // 01/01 01:00 UTC ainda é 31/12 em Brasília.
  const key = withClock('2027-01-01T01:00:00Z', () => service.generateAccessKey(config, 1, 1, '55'));
  assert.equal(key.slice(2, 6), '2612');
  assert.equal(key.length, 44);
});
