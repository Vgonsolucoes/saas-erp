// E0008 do Emissor Nacional: dhEmi da DPS não pode ser posterior ao processamento. A DPS é datada
// com uma margem para trás e a competência nunca fica depois da emissão.
const test = require('node:test');
const assert = require('node:assert/strict');
const { NfseService } = require('../dist/modules/fiscal/services/nfse.service');

const service = new NfseService(null, null, null, null, null, null);
const config = { cnpj: '12345678000100', cityCode: '3106705', environment: 2, dpsSeries: 1, nfseSeries: 1, municipalRegistration: '123', simplesNacional: false };
const invoice = { number: 1, series: 1, recipientCnpj: '98765432000100', recipientName: 'Cliente', totalValue: 100, taxDetails: {} };
const build = (serviceData = {}) => service.buildDpsXml(config, invoice, { description: 'Serviço', serviceCode: '010101', ...serviceData }, 'DPS1', true);
const tag = (xml, name) => (xml.match(new RegExp(`<${name}>([^<]*)</${name}>`)) || [])[1];
// Mesmo instante, lido como horário de Brasília.
const brt = (ms) => new Date(ms - 3 * 3600000).toISOString().slice(0, 19) + '-03:00';

function withClock(iso, fn) {
  const realNow = Date.now;
  Date.now = () => new Date(iso).getTime();
  try { return fn(); } finally { Date.now = realNow; }
}

test('dhEmi sai 3 minutos antes do relógio do servidor, em horário de Brasília', () => {
  const now = Date.parse('2026-12-07T15:00:00Z');
  const xml = withClock('2026-12-07T15:00:00Z', () => build());
  assert.equal(tag(xml, 'dhEmi'), brt(now - 180000));
  assert.equal(tag(xml, 'dhEmi'), '2026-12-07T11:57:00-03:00');
  assert.equal(tag(xml, 'dCompet'), '2026-12-07');
});

test('margem configurável por NFSE_DHEMI_MARGIN_SECONDS', () => {
  process.env.NFSE_DHEMI_MARGIN_SECONDS = '600';
  try {
    const xml = withClock('2026-12-07T15:00:00Z', () => build());
    assert.equal(tag(xml, 'dhEmi'), '2026-12-07T11:50:00-03:00');
  } finally { delete process.env.NFSE_DHEMI_MARGIN_SECONDS; }
});

test('logo após a meia-noite a competência "hoje" acompanha a data da emissão (dia anterior)', () => {
  // 00:01 em Brasília = 03:01 UTC; com a margem, dhEmi fica em 23:58 do dia 6.
  const xml = withClock('2026-12-07T03:01:00Z', () => build({ competencia: '2026-12-07' }));
  assert.equal(tag(xml, 'dhEmi'), '2026-12-06T23:58:00-03:00');
  assert.equal(tag(xml, 'dCompet'), '2026-12-06');
});

test('competência informada no passado é preservada', () => {
  const xml = withClock('2026-12-07T15:00:00Z', () => build({ competencia: '2026-11-30' }));
  assert.equal(tag(xml, 'dCompet'), '2026-11-30');
});
