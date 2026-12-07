import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as https from 'https';
import * as zlib from 'zlib';
import * as forge from 'node-forge';
import { SignedXml } from 'xml-crypto';
import { PDFDocument } from 'pdf-lib';
import { Invoice } from '../entities/invoice.entity';
import { FiscalConfig } from '../entities/fiscal-config.entity';
import { CertificateService } from './certificate.service';
import { AuditService } from '../../audit/audit.service';
import { MunicipalitiesService } from '../../platform/municipalities.service';
import { renderDanfseFromXml } from './danfse-local';
import { CompanyProfile } from '../../company-profile/entities/company-profile.entity';

@Injectable()
export class NfseService {
  private readonly logger = new Logger(NfseService.name);

  constructor(
    @InjectRepository(Invoice)
    private invoiceRepository: Repository<Invoice>,
    @InjectRepository(FiscalConfig)
    private configRepository: Repository<FiscalConfig>,
    private certificateService: CertificateService,
    private auditService: AuditService,
    private municipalitiesService: MunicipalitiesService,
    @InjectRepository(CompanyProfile)
    private companyRepository: Repository<CompanyProfile>,
  ) {}

  // Logo cadastrada em Empresa; sem ela, a da configuracao fiscal (comportamento anterior).
  private async resolveLogo(config: FiscalConfig | null): Promise<string | undefined> {
    const profile = config?.tenantId ? await this.companyRepository.findOne({ where: { tenantId: config.tenantId } }) : null;
    return profile?.logo || config?.companyLogo || undefined;
  }

  // Municipios que aderiram ao Emissor Nacional (ex.: Betim/MG) emitem direto na SEFIN Nacional,
  // com o certificado A1 do tenant (mTLS), sem passar pelo Cidade360.
  private async isNacional(config: FiscalConfig, competence?: string): Promise<boolean> {
    if (!config?.cityCode) return false;
    const municipality = await this.municipalitiesService.findByIbgeCode(config.cityCode);
    if (municipality?.provider === 'nfse_nacional') return true;

    // A partir da competência 01/11/2026, ME/EPP do Simples em municípios
    // que ainda possuem emissor próprio devem usar a SEFIN Nacional. Sem esse
    // desvio, o Cidade360 devolve a rejeição P3084 para competências de novembro.
    const value = String(competence || '').slice(0, 10);
    const effective = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : this.brazilToday();
    const isSimples = Number(config.taxRegime) !== 3;
    return isSimples && effective >= '2026-11-01';
  }

  private brazilToday(): string {
    const now = new Date();
    const brDate = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${brDate.getUTCFullYear()}-${pad(brDate.getUTCMonth() + 1)}-${pad(brDate.getUTCDate())}`;
  }

  private async enrichRecipientFromCep(serviceData: any): Promise<void> {
    const cep = String(serviceData?.recipientCep || '').replace(/\D/g, '');
    if (cep.length !== 8) return;
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      if (!response.ok) return;
      const data = await response.json() as any;
      if (data?.erro || !/^\d{7}$/.test(String(data?.ibge || ''))) return;
      // O CEP é a fonte de verdade para o município do tomador. Isso corrige
      // cadastros antigos com cityCode vazio/incorreto e evita o E0240.
      serviceData.recipientCityCode = String(data.ibge);
      if (data.localidade) serviceData.recipientCity = data.localidade;
      if (data.uf) serviceData.recipientUf = data.uf;
      if (!serviceData.recipientNeighborhood && data.bairro) serviceData.recipientNeighborhood = data.bairro;
      if (!serviceData.recipientAddress && data.logradouro) serviceData.recipientAddress = data.logradouro;
    } catch (error: any) {
      this.logger.warn(`Não foi possível validar o CEP do tomador ${cep}: ${error?.message || error}`);
    }
  }

  // URLs editaveis: o tenant (ou o catalogo da plataforma) pode sobrescrever o padrao sem novo deploy.
  private async nacionalUrls(config: FiscalConfig): Promise<{ sefin: string; adn: string }> {
    const production = config.environment === 1;
    const municipality = await this.municipalitiesService.findByIbgeCode(config.cityCode);
    // Um endereco do Cidade360 deixado na configuracao (tenant que trocou de municipio) nao serve para a SEFIN.
    const usable = (url?: string | null) => (url && !/cidade360/i.test(url) ? url : undefined);
    const custom = production
      ? (usable(config.nfseApiUrl) || usable(municipality?.nfseApiUrl))
      : (usable(config.nfseTestUrl) || usable(municipality?.nfseTestUrl));
    let sefin = (custom || (production ? 'https://sefin.nfse.gov.br/SefinNacional' : 'https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional')).trim().replace(/\/+$/, '');
    // A produção restrita publica a API sob /API/SefinNacional. Mantém
    // compatibilidade com configurações antigas salvas sem esse segmento.
    if (!production && /sefin\.producaorestrita\.nfse\.gov\.br/i.test(sefin) && !/\/API\/SefinNacional/i.test(sefin)) {
      sefin = sefin.replace(/\/SefinNacional$/i, '/API/SefinNacional');
    }
    const adn = production ? 'https://adn.nfse.gov.br' : 'https://adn.producaorestrita.nfse.gov.br';
    return { sefin, adn };
  }

  private gunzipB64(value?: string): string | null {
    if (!value) return null;
    try { return zlib.gunzipSync(Buffer.from(value, 'base64')).toString('utf-8'); } catch { return null; }
  }

  private async reserveNfseNumber(configId: string, series: number): Promise<number> {
    return this.configRepository.manager.transaction(async manager => {
      const rows = await manager.query(`SELECT nfse_next_number FROM fiscal_config WHERE id=$1 FOR UPDATE`, [configId]);
      if (!rows[0]) throw new BadRequestException('Configuração fiscal não encontrada durante a reserva da numeração');
      const current = Number(rows[0].nfse_next_number);
      if (!Number.isSafeInteger(current) || current <= 0) {
        throw new BadRequestException(`Próximo número da NFS-e inválido na configuração: ${rows[0].nfse_next_number ?? 'vazio'}`);
      }
      const history = await manager.query(
        `SELECT i.number, i.status FROM invoices i
         WHERE i.type='nfse' AND i.series=$1 AND i.number IS NOT NULL
           AND (i.tenant_id = (SELECT tenant_id FROM fiscal_config WHERE id=$2) OR i.tenant_id IS NULL)
         ORDER BY i.number`,
        [series, configId],
      );
      const used = new Set(history.filter((row: any) => !['rejeitada', 'erro'].includes(String(row.status).toLowerCase())).map((row: any) => Number(row.number)).filter((value: number) => Number.isSafeInteger(value) && value > 0));
      // Respeita o próximo número configurado e nunca reinicia a série em 1.
      // Só avança quando o número configurado já está ocupado; uma rejeição
      // definitiva devolve o ponteiro e permite reutilizá-lo.
      let reserved = current;
      while (used.has(reserved)) reserved++;
      await manager.query(`UPDATE fiscal_config SET nfse_next_number=$2, updated_at=NOW() WHERE id=$1`, [configId, reserved + 1]);
      return reserved;
    });
  }

  private async releaseNfseNumber(configId: string, number: number): Promise<void> {
    await this.configRepository.manager.transaction(async manager => {
      const rows = await manager.query(`SELECT nfse_next_number AS "nextNumber" FROM fiscal_config WHERE id=$1 FOR UPDATE`, [configId]);
      if (rows[0] && Number(rows[0].nextNumber) === number + 1) {
        await manager.query(`UPDATE fiscal_config SET nfse_next_number=$2, updated_at=NOW() WHERE id=$1`, [configId, number]);
      }
    });
  }
  async emit(invoiceId: string, serviceData: any, certId: string): Promise<Invoice> {
    const invoice = await this.invoiceRepository.findOne({ where: { id: invoiceId } });
    if (!invoice) throw new BadRequestException('Nota nao encontrada');
    invoice.taxDetails = { ...invoice.taxDetails, emissionInput: serviceData };
    await this.invoiceRepository.save(invoice);

    const config = await this.configRepository.findOne({ where: {} });
    if (!config) throw new BadRequestException('Configuracao fiscal nao encontrada. Acesse Modulo Fiscal > Configuracao e preencha os dados.');
    if (!config.cnpj) throw new BadRequestException('CNPJ nao configurado. Acesse Modulo Fiscal > Configuracao.');
    if (!config.cityCode) throw new BadRequestException('Codigo do municipio nao configurado. Acesse Modulo Fiscal > Configuracao.');

    const nacional = await this.isNacional(config, serviceData?.competencia || serviceData?.competence);
    const baseUrl = nacional ? (await this.nacionalUrls(config)).sefin : await this.getBaseUrl(config);
    if (!baseUrl) throw new BadRequestException(`URL da API NFS-e (${config.environment === 1 ? 'producao' : 'homologacao'}) nao configurada. Acesse Modulo Fiscal > Configuracao e preencha o campo "URL API NFS-e${config.environment !== 1 ? ' Teste' : ''}".`);

    const agent = await this.certificateService.getHttpsAgent(certId);

    try {
      await this.enrichRecipientFromCep(serviceData);
      invoice.status = 'processando';
      const reservedNumber = await this.reserveNfseNumber(config.id, config.nfseSeries);
      config.nfseNextNumber = reservedNumber;
      invoice.number = reservedNumber;
      invoice.series = config.nfseSeries;
      await this.invoiceRepository.save(invoice);

      const cnpj = (config.cnpj || '').replace(/\D/g, '');
      const now = new Date();
      // Padrao nacional: DPS + cLocEmi(7) + tpInsc(1: 2=CNPJ) + CNPJ(14) + serie(5) + nDPS(15) = 45 caracteres.
      const dpsId = (nacional ? 'DPS' + String(config.cityCode).padStart(7, '0') + '2' : 'DPS') + cnpj.padStart(14, '0') + String(config.nfseSeries).padStart(5, '0') + String(reservedNumber).padStart(15, '0');

      if (nacional) {
        // Producao e homologacao do Emissor Nacional nao trocam de leiaute na mesma data: a homologacao ja exige finNFSe
        // (NT 009) e a producao ainda nao. Comeca pelo esperado do ambiente e, se o esquema reclamar de finNFSe, tenta o outro.
        const sendNacional = async (withFinNFSe: boolean) => {
          const dps = this.buildDpsXml(config, invoice, serviceData, dpsId, true, withFinNFSe);
          invoice.xmlSent = dps;
          const signed = await this.signXml(dps, certId);
          this.logger.log('XML assinado (primeiros 500 chars): ' + signed.substring(0, 500));
          // O Emissor Nacional exige a declaracao UTF-8 no XML (E1229); a assinatura nao a inclui.
          const gz = zlib.gzipSync(Buffer.from('<?xml version="1.0" encoding="UTF-8"?>' + signed, 'utf-8')).toString('base64');
          return this.emitNacional(invoice, baseUrl, gz, agent, dpsId, config.id);
        };
        const firstTry = config.environment !== 1;
        try {
          return await sendNacional(firstTry);
        } catch (error: any) {
          if (!/finNFSe/.test(String(error?.message))) throw error;
          this.logger.warn('Leiaute com finNFSe=' + firstTry + ' recusado; tentando com finNFSe=' + !firstTry);
          return await sendNacional(!firstTry);
        }
      }

      // Montar XML DPS (Declaracao de Prestacao de Servicos) conforme padrao nacional
      const xml = this.buildDpsXml(config, invoice, serviceData, dpsId, nacional);
      invoice.xmlSent = xml;

      // Assinar XML com certificado A1
      const signedXml = await this.signXml(xml, certId);
      this.logger.log('XML assinado (primeiros 500 chars): ' + signedXml.substring(0, 500));
      this.logger.log('XML assinado (ultimos 200 chars): ' + signedXml.substring(signedXml.length - 200));

      // Compactar em GZip e converter para Base64
      // O Emissor Nacional exige a declaracao UTF-8 no XML (E1229); a assinatura nao a inclui.
      const xmlToSend = nacional ? '<?xml version="1.0" encoding="UTF-8"?>' + signedXml : signedXml;
      const xmlGzipB64 = zlib.gzipSync(Buffer.from(xmlToSend, 'utf-8')).toString('base64');

      if (nacional) return await this.emitNacional(invoice, baseUrl, xmlGzipB64, agent, dpsId, config.id);

      // Montar payload conforme API Cidade360
      const payload = {
        loteXmlGZipB64: [xmlGzipB64],
        dadosExtras: [],
      };

      // Enviar para API Cidade360 - EnviarSincrono
      const response = await this.apiRequest(baseUrl + '/EnviarSincrono', 'POST', payload, agent);

      this.logger.log('Resposta Cidade360: ' + JSON.stringify(response).substring(0, 500));

      if (response.processado && response.lote?.length > 0) {
        const item = response.lote[0];
        if (item.statusProcessamento === 'SUCESSO') {
          invoice.status = 'autorizada';
          invoice.accessKey = item.chaveAcesso || '';
          invoice.verificationCode = item.codAutenticidade || '';
          invoice.protocolNumber = response.protocolo || '';
          invoice.issuedAt = new Date();
          if (item.xmlGZipB64) {
            try {
              const xmlBuf = zlib.gunzipSync(Buffer.from(item.xmlGZipB64, 'base64'));
              invoice.xmlAuthorized = xmlBuf.toString('utf-8');
            } catch { invoice.xmlAuthorized = item.xmlGZipB64; }
          }
        } else {
          invoice.status = 'rejeitada';
          const erros = item.erros?.map((e: any) => e.codigo + ': ' + e.descricao).join('; ') || 'Erro desconhecido';
          invoice.rejectionReason = erros;
        }
      } else if (response.protocolo && !response.processado) {
        // Assincrono - salvar protocolo para consulta posterior
        invoice.status = 'processando';
        invoice.protocolNumber = response.protocolo;
        invoice.observations = 'Lote enviado. Consulte o protocolo para verificar o resultado.';
      } else {
        invoice.status = 'rejeitada';
        invoice.rejectionReason = JSON.stringify(response);
      }

      // Resposta assíncrona ainda precisa ser consultada pelo job; rejeições e
      // autorizações síncronas já encerraram o processamento.
      invoice.queueStatus = invoice.status === 'processando' ? 'pendente' : 'processado';
      if (invoice.status === 'rejeitada') await this.releaseNfseNumber(config.id, reservedNumber);

      await this.invoiceRepository.save(invoice);

      return invoice;
    } catch (e) {
      this.logger.error('Falha ao emitir NFS-e (' + (nacional ? 'Emissor Nacional' : 'Cidade360') + '): ' + e.message);
      invoice.status = 'rejeitada';
      invoice.queueStatus = 'erro';
      invoice.retryCount = Number(invoice.retryCount || 0) + 1;
      invoice.nextRetryAt = new Date(Date.now() + Math.min(invoice.retryCount, 24) * 60 * 60 * 1000);
      invoice.rejectionReason = e.message;
      await this.invoiceRepository.save(invoice);
      throw new BadRequestException('Erro ao emitir NFS-e: ' + e.message);
    }
  }

  private async emitNacional(invoice: Invoice, sefinUrl: string, xmlGzipB64: string, agent: any, dpsId: string, configId: string): Promise<Invoice> {
    const response = await this.apiRequest(sefinUrl + '/nfse', 'POST', { dpsXmlGZipB64: xmlGzipB64 }, agent, { label: 'Emissor Nacional' });
    this.logger.log('Resposta Emissor Nacional: ' + JSON.stringify(response).substring(0, 500));
    const erros = Array.isArray(response?.erros) ? response.erros : [];
    if (erros.length || !response?.chaveAcesso) {
      invoice.status = 'rejeitada';
      invoice.rejectionReason = erros.length
        ? erros.map((e: any) => `${e.codigo || ''}${e.codigo ? ': ' : ''}${e.descricao || ''}${e.complemento ? ' (' + e.complemento + ')' : ''}`).join('; ')
        : JSON.stringify(response);
    } else {
      invoice.status = 'autorizada';
      invoice.accessKey = response.chaveAcesso;
      // O idDps da resposta e o Id da NFS-e (53 caracteres) e estoura a coluna de 50; guardamos o Id da DPS (45), que e o que a consulta usa.
      invoice.protocolNumber = dpsId;
      invoice.issuedAt = new Date();
      invoice.xmlAuthorized = this.gunzipB64(response.nfseXmlGZipB64) || invoice.xmlAuthorized;
    }
    invoice.queueStatus = 'processado';
    if (invoice.status === 'rejeitada' && invoice.number != null) {
      await this.releaseNfseNumber(configId, Number(invoice.number));
    }
    await this.invoiceRepository.save(invoice);
    return invoice;
  }

  async consultProtocol(protocolo: string, certId: string, competence?: string): Promise<any> {
    const config = await this.configRepository.findOne({ where: {} });
    const agent = await this.certificateService.getHttpsAgent(certId);
    // No Emissor Nacional o "protocolo" guardado e o Id da DPS: a consulta devolve a chave de acesso.
    if (await this.isNacional(config, competence)) return this.apiRequest((await this.nacionalUrls(config)).sefin + '/dps/' + encodeURIComponent(protocolo), 'GET', null, agent, { label: 'Emissor Nacional' });
    const baseUrl = await this.getBaseUrl(config);
    return this.apiRequest(baseUrl + '/ConsultarProtocolo/' + encodeURIComponent(protocolo), 'GET', null, agent);
  }

  async consult(chave: string, certId: string, competence?: string): Promise<any> {
    const config = await this.configRepository.findOne({ where: {} });
    const agent = await this.certificateService.getHttpsAgent(certId);
    if (await this.isNacional(config, competence)) return this.apiRequest((await this.nacionalUrls(config)).sefin + '/nfse/' + encodeURIComponent(chave), 'GET', null, agent, { label: 'Emissor Nacional' });
    const baseUrl = await this.getBaseUrl(config);
    return this.apiRequest(baseUrl + '/ConsultarNFSe/' + encodeURIComponent(chave), 'GET', null, agent);
  }

  async queryInvoiceStatus(invoice: Invoice): Promise<any> {
    if (!invoice.certificateId) throw new BadRequestException('Nota sem certificado A1 vinculado');
    if (!invoice.accessKey && !invoice.protocolNumber) {
      // Uma rejeição síncrona não gera chave/protocolo. Ela já foi processada e
      // deve exibir o motivo original, não ser reenviada ao endpoint de consulta.
      return {
        configured: true,
        status: invoice.status || 'rejeitada',
        rejectionReason: invoice.rejectionReason || 'Nota rejeitada sem chave de acesso ou protocolo.',
        message: invoice.rejectionReason || 'Nota rejeitada sem chave de acesso ou protocolo.',
      };
    }

    const competence = (invoice.taxDetails as any)?.competencia;
    const response = invoice.accessKey
      ? await this.consult(invoice.accessKey, invoice.certificateId, competence)
      : await this.consultProtocol(invoice.protocolNumber, invoice.certificateId, competence);
    if (response?.nfseXmlGZipB64 || response?.chaveAcesso) {
      // Emissor Nacional: se a nota existe na consulta ela esta emitida; o cancelamento e tratado pelo evento.
      return {
        configured: true,
        provider: 'nfse_nacional',
        status: invoice.status === 'cancelada' ? 'cancelada' : 'autorizada',
        situacao: invoice.status === 'cancelada' ? 'CANCELADA' : 'AUTORIZADA',
        protocolo: invoice.protocolNumber,
        accessKey: response.chaveAcesso || invoice.accessKey,
        verificationCode: invoice.verificationCode,
        raw: response,
      };
    }
    return this.normalizeStatusResponse(response, invoice);
  }

  async downloadPdf(chave: string, certId: string): Promise<Buffer> {
    const config = await this.configRepository.findOne({ where: {} });
    const invoiceForProvider = await this.invoiceRepository.findOne({ where: { accessKey: chave } });
    const logo = await this.resolveLogo(config);
    const agent = await this.certificateService.getHttpsAgent(certId);
    if (await this.isNacional(config, (invoiceForProvider?.taxDetails as any)?.competencia)) {
      // O DANFSe oficial do portal nem sempre esta no ar (404): nesse caso o PDF e gerado aqui a partir do XML autorizado.
      try {
        const pdf = await this.apiRequest((await this.nacionalUrls(config)).adn + '/danfse/' + encodeURIComponent(chave), 'GET', null, agent, { label: 'Emissor Nacional', binary: true });
        if (Buffer.isBuffer(pdf) && pdf.subarray(0, 4).toString() === '%PDF') return this.applyCompanyLogo(pdf, logo);
      } catch (error: any) {
        this.logger.warn('DANFSe oficial indisponivel, gerando PDF local: ' + error?.message);
      }
      if (!invoiceForProvider?.xmlAuthorized) throw new BadRequestException('PDF (DANFSe) nao disponivel: a nota nao tem XML autorizado salvo');
      return renderDanfseFromXml(invoiceForProvider.xmlAuthorized, chave, logo);
    }
    const baseUrl = await this.getBaseUrl(config);
    const response = await this.apiRequest(baseUrl + '/DownloadPDFChave/' + encodeURIComponent(chave), 'GET', null, agent);
    if (response.pdfGZipB64) {
      const officialPdf = zlib.gunzipSync(Buffer.from(response.pdfGZipB64, 'base64'));
      return this.applyCompanyLogo(officialPdf, logo);
    }
    throw new BadRequestException('PDF nao disponivel: ' + JSON.stringify(response));
  }

  private async applyCompanyLogo(pdfBuffer: Buffer, companyLogo?: string): Promise<Buffer> {
    if (!companyLogo) return pdfBuffer;
    const match = companyLogo.match(/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\r\n]+)$/i);
    if (!match) return pdfBuffer;
    try {
      const pdf = await PDFDocument.load(pdfBuffer);
      const imageBytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
      const image = match[1].toLowerCase() === 'png' ? await pdf.embedPng(imageBytes) : await pdf.embedJpg(imageBytes);
      const page = pdf.getPages()[0];
      if (!page) return pdfBuffer;
      const original = image.scale(1);
      const scale = Math.min(100 / original.width, 38 / original.height, 1);
      const width = original.width * scale;
      const height = original.height * scale;
      page.drawImage(image, { x: 28, y: page.getHeight() - height - 22, width, height });
      return Buffer.from(await pdf.save());
    } catch (error: any) {
      this.logger.warn(`Não foi possível aplicar a logo na NFS-e: ${error?.message || error}`);
      return pdfBuffer;
    }
  }
  async downloadXmlFromApi(chave: string, certId: string): Promise<string> {
    const config = await this.configRepository.findOne({ where: {} });
    const invoiceForProvider = await this.invoiceRepository.findOne({ where: { accessKey: chave } });
    const agent = await this.certificateService.getHttpsAgent(certId);
    if (await this.isNacional(config, (invoiceForProvider?.taxDetails as any)?.competencia)) {
      const nacionalXml = this.gunzipB64((await this.consult(chave, certId, (invoiceForProvider?.taxDetails as any)?.competencia))?.nfseXmlGZipB64);
      if (nacionalXml) return nacionalXml;
      throw new BadRequestException('XML nao disponivel no Emissor Nacional');
    }
    const baseUrl = await this.getBaseUrl(config);
    const response = await this.apiRequest(baseUrl + '/ConsultarNFSe/' + encodeURIComponent(chave), 'GET', null, agent);
    if (response.notas?.length > 0 && response.notas[0].xmlGZipB64) {
      const xmlBuf = zlib.gunzipSync(Buffer.from(response.notas[0].xmlGZipB64, 'base64'));
      return xmlBuf.toString('utf-8');
    }
    throw new BadRequestException('XML nao disponivel: ' + JSON.stringify(response));
  }

  async cancel(invoiceId: string, reason: string, certId: string, userId?: string): Promise<Invoice> {
    const invoice = await this.invoiceRepository.findOne({ where: { id: invoiceId } });
    if (!invoice) throw new BadRequestException('Nota nao encontrada');
    if (invoice.status !== 'autorizada') throw new BadRequestException('Apenas notas autorizadas podem ser canceladas');

    const config = await this.configRepository.findOne({ where: {} });
    const agent = await this.certificateService.getHttpsAgent(certId);
    const nacional = await this.isNacional(config, (invoice.taxDetails as any)?.competencia);
    const baseUrl = nacional ? (await this.nacionalUrls(config)).sefin : await this.getBaseUrl(config);

    try {
      // Montar XML de evento de cancelamento
      const cnpj = (config.cnpj || '').replace(/\D/g, '');
      const cancelXml = this.buildCancelEventXml(invoice, cnpj, reason, config.environment);
      // Assinar XML de cancelamento com certificado
      const signedCancelXml = await this.signCancelXml(cancelXml, certId);
      const xmlGzipB64 = zlib.gzipSync(Buffer.from(nacional ? '<?xml version="1.0" encoding="UTF-8"?>' + signedCancelXml : signedCancelXml, 'utf-8')).toString('base64');

      let response: any = {};
      if (nacional) {
        if (!invoice.accessKey) throw new Error('Nota sem chave de acesso');
        response = await this.apiRequest(baseUrl + '/nfse/' + encodeURIComponent(invoice.accessKey) + '/eventos', 'POST', { pedidoRegistroEventoXmlGZipB64: xmlGzipB64 }, agent, { label: 'Emissor Nacional' });
        const erros = Array.isArray(response?.erros) ? response.erros : [];
        if (erros.length) throw new Error(erros.map((e: any) => (e.codigo ? e.codigo + ': ' : '') + (e.descricao || '')).join('; '));
        invoice.status = 'cancelada';
        invoice.cancelReason = reason;
        invoice.cancelProtocol = String(response?.idEvento || response?.protocolo || '').slice(0, 50);
        invoice.canceledAt = new Date();
        invoice.xmlCancel = this.gunzipB64(response?.eventoXmlGZipB64) || invoice.xmlCancel;
      } else {
        response = await this.apiRequest(baseUrl + '/EnviarSincrono', 'POST', { loteXmlGZipB64: [xmlGzipB64], dadosExtras: [] }, agent);
      }

      if (nacional) {
        // ja tratado acima
      } else if (response.processado && response.lote?.[0]?.statusProcessamento === 'SUCESSO') {
        invoice.status = 'cancelada';
        invoice.cancelReason = reason;
        invoice.cancelProtocol = response.protocolo || '';
        invoice.canceledAt = new Date();
        if (response.lote[0].xmlGZipB64) {
          try { invoice.xmlCancel = zlib.gunzipSync(Buffer.from(response.lote[0].xmlGZipB64, 'base64')).toString('utf-8'); }
          catch { invoice.xmlCancel = response.lote[0].xmlGZipB64; }
        }
      } else {
        const erros = response.lote?.[0]?.erros?.map((e: any) => e.descricao).join('; ') || JSON.stringify(response);
        throw new Error(erros);
      }

      const saved = await this.invoiceRepository.save(invoice);
      await this.auditService.safeCreate({
        userId,
        action: 'fiscal.nfse_cancelled',
        entity: 'invoice',
        entityId: saved.id,
        newData: {
          status: saved.status,
          reason,
          cancelProtocol: saved.cancelProtocol,
          accessKey: saved.accessKey,
        },
      });
      return saved;
    } catch (e) {
      throw new BadRequestException('Erro ao cancelar: ' + e.message);
    }
  }

  private async signXml(xml: string, certId: string): Promise<string> {
    const { pfx, password } = await this.certificateService.getPfxBuffer(certId);

    // Extrair chave privada e certificado do PFX
    const asn1 = forge.asn1.fromDer(pfx.toString('binary'));
    const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, password);

    // Obter chave privada
    const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag });
    const keyBag = keyBags[forge.pki.oids.pkcs8ShroudedKeyBag];
    if (!keyBag || keyBag.length === 0) throw new BadRequestException('Chave privada nao encontrada no certificado');
    const privateKeyPem = forge.pki.privateKeyToPem(keyBag[0].key);

    // Obter certificado
    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
    const certBag = certBags[forge.pki.oids.certBag];
    if (!certBag || certBag.length === 0) throw new BadRequestException('Certificado nao encontrado no PFX');
    const certPem = forge.pki.certificateToPem(certBag[0].cert);

    // Limpar XML (sem quebras de linha) e remover declaracao XML
    let cleanXml = xml.replace(/>\s+</g, '><').replace(/\n/g, '').replace(/\r/g, '').trim();
    cleanXml = cleanXml.replace(/<\?xml[^?]*\?>/g, '').trim();

    // Extrair o Id do infDPS para referencia
    const idMatch = cleanXml.match(/Id="([^"]+)"/);
    const refId = idMatch ? idMatch[1] : '';

    // Assinar com xml-crypto
    const certBase64 = certPem.replace(/-----BEGIN CERTIFICATE-----/g, '').replace(/-----END CERTIFICATE-----/g, '').replace(/\s/g, '');

    const sig = new SignedXml({
      privateKey: privateKeyPem,
      canonicalizationAlgorithm: 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
      signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
      getKeyInfoContent: () => `<X509Data><X509Certificate>${certBase64}</X509Certificate></X509Data>`,
    } as any);

    sig.addReference({
      xpath: `//*[@Id='${refId}']`,
      digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
      transforms: [
        'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
        'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
      ],
    });

    sig.computeSignature(cleanXml, {
      prefix: '',
      location: { reference: `//*[local-name()='DPS']`, action: 'append' },
    });

    let result = sig.getSignedXml();
    // Garantir que nao tem declaracao XML
    result = result.replace(/<\?xml[^?]*\?>/g, '').trim();
    return result;
  }

  private buildDpsXml(config: FiscalConfig, invoice: Invoice, serviceData: any, dpsId: string, nacional = false, withFinNFSe = nacional): string {
    const cnpj = (config.cnpj || '').replace(/\D/g, '').padStart(14, '0');
    const recipientDoc = (invoice.recipientCnpj || '').replace(/\D/g, '');
    // O Emissor Nacional recusa (E0008) DPS com dhEmi posterior ao momento em que ele processa a
    // nota. Basta o relógio do servidor estar alguns segundos adiantado em relação ao da Receita para
    // isso acontecer, então a emissão é datada com uma margem para trás (NFSE_DHEMI_MARGIN_SECONDS,
    // padrão 180 s). Datar um pouco antes é aceito; depois, nunca.
    const marginSeconds = Math.max(0, Number(process.env.NFSE_DHEMI_MARGIN_SECONDS ?? 180) || 0);
    const now = new Date(Date.now() - marginSeconds * 1000);
    // Converter para horário de Brasília (UTC-3)
    const brDate = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const dhEmi = `${brDate.getUTCFullYear()}-${pad(brDate.getUTCMonth()+1)}-${pad(brDate.getUTCDate())}T${pad(brDate.getUTCHours())}:${pad(brDate.getUTCMinutes())}:${pad(brDate.getUTCSeconds())}-03:00`;
    const requestedCompetence = String(serviceData?.competencia || serviceData?.competence || '').slice(0, 10);
    const emissionDay = dhEmi.slice(0, 10);
    // A competência não pode ser posterior à emissão: logo após a meia-noite a margem acima ainda
    // data a DPS no dia anterior, e uma competência "hoje" ficaria depois dela.
    const dCompet = /^\d{4}-\d{2}-\d{2}$/.test(requestedCompetence) && requestedCompetence <= emissionDay
      ? requestedCompetence
      : emissionDay;
    const valor = Number(invoice.totalValue).toFixed(2);
    const taxDetails = invoice.taxDetails || {};
    const iss = taxDetails.iss || {};
    const pisCofins = taxDetails.pisCofins || {};
    const ibsCbs = taxDetails.ibsCbs || {};
    const aliqFormatted = Number(iss.rate ?? serviceData?.aliquota ?? 5).toFixed(2);
    // ISSQN Retido: 1 = não retido, 2 = retido pelo tomador
    const issRetentionType = iss.retentionType || (serviceData?.issRetido ? '2' : '1');
    let codTribNac = serviceData?.codTribNacional || config.defaultServiceCode || '010701';
    codTribNac = codTribNac.replace(/\D/g, '').slice(0, 6);

    // Emissor Nacional: a IM e opcional, entao prestador sem inscricao municipal omite a tag em vez de mandar valor falso.
    const imDigits = String(config.cityRegistration || '').replace(/\D/g, '');
    const imTag = imDigits ? '<IM>' + imDigits + '</IM>' : nacional ? '' : '<IM>000000</IM>';
    const serie = String(config.nfseSeries).padStart(5, '0');
    const nDPS = String(config.nfseNextNumber).padStart(15, '0');

    // opSimpNac: 1=Não optante, 2=MEI, 3=Optante Simples Nacional (exceto MEI)
    // taxRegime segue o mesmo domínio do CRT da NFe: 1=Simples Nacional, 2=Simples Nacional excesso sublimite, 3=Regime Normal
    const opSimpNac = config.taxRegime === 3 ? '1' : '3';

    // TSIdDPS: DPS + cLocEmi(7) + tpInsc(1:CPF=1,CNPJ=2) + doc(14) + serie(5) + nDPS(15) = 45 chars total
    const nDPSPad = String(config.nfseNextNumber).padStart(15, '0');
    const idDps = 'DPS' + config.cityCode + '2' + cnpj + serie + nDPSPad;

    // Dados do tomador (endereco do cliente)
    const tomaAddress = serviceData?.recipientAddress || '';
    const tomaCep = (serviceData?.recipientCep || '').replace(/\D/g, '');
    const tomaNeighborhood = serviceData?.recipientNeighborhood || 'Centro';
    const tomaCity = serviceData?.recipientCity || '';
    const tomaUf = serviceData?.recipientUf || '';
    const tomaEmail = serviceData?.recipientEmail || '';

    // Separar logradouro e numero (formato: "Rua X, 123" ou "Rua X 123")
    let xLgr = 'Endereco';
    let nro = '0';
    if (tomaAddress) {
      if (tomaAddress.includes(',')) {
        const parts = tomaAddress.split(',').map((s: string) => s.trim());
        xLgr = parts[0] || 'Endereco';
        nro = parts[1] || '0';
      } else {
        // Tentar extrair número do final
        const match = tomaAddress.match(/^(.+?)\s+(\d+)\s*$/);
        if (match) { xLgr = match[1]; nro = match[2]; }
        else { xLgr = tomaAddress; nro = 'SN'; }
      }
    }

    // Montar bloco endereco do tomador (obrigatorio para CNPJ)
    let tomaEndBlock = '';
    if (recipientDoc.length === 14) {
      // Usar código do município do cliente (se disponível via serviceData) ou do emitente como fallback
      const cMunToma = serviceData?.recipientCityCode || serviceData?.recipientCMun || config.cityCode;
      tomaEndBlock = `<end><endNac><cMun>${cMunToma}</cMun><CEP>${tomaCep || '32010000'}</CEP></endNac><xLgr>${this.escapeXml(xLgr)}</xLgr><nro>${this.escapeXml(nro)}</nro><xBairro>${this.escapeXml(tomaNeighborhood)}</xBairro></end>`;
    }

    // Montar bloco email do tomador (opcional)
    const tomaEmailBlock = tomaEmail ? `<email>${this.escapeXml(tomaEmail)}</email>` : '';
    const pisCofinsBlock = pisCofins.enabled
      ? `<tribFed><piscofins><CST>${pisCofins.cst}</CST><vBCPisCofins>${Number(pisCofins.base).toFixed(2)}</vBCPisCofins><pAliqPis>${Number(pisCofins.pisRate).toFixed(2)}</pAliqPis><pAliqCofins>${Number(pisCofins.cofinsRate).toFixed(2)}</pAliqCofins><vPis>${Number(pisCofins.pisValue).toFixed(2)}</vPis><vCofins>${Number(pisCofins.cofinsValue).toFixed(2)}</vCofins><tpRetPisCofins>${pisCofins.retentionType}</tpRetPisCofins></piscofins>${Number(pisCofins.retainedSocialContributions || 0) > 0 ? `<vRetCSLL>${Number(pisCofins.retainedSocialContributions).toFixed(2)}</vRetCSLL>` : ''}</tribFed>`
      : '';
    // E0625: optante do Simples (opSimpNac 3) sem retencao do ISSQN (tpRetISSQN 1) nao pode informar aliquota no Emissor Nacional.
    const pAliqTag = nacional && opSimpNac === '3' && String(issRetentionType) === '1' ? '' : '<pAliq>' + aliqFormatted + '</pAliq>';
    // E0712: ME/EPP do Simples nao informa indTotTrib no Emissor Nacional; informa o percentual aproximado (pTotTribSN).
    const totTribTag = nacional && opSimpNac === '3'
      ? '<totTrib><pTotTribSN>' + Number(serviceData?.pTotTribSN ?? 0).toFixed(2) + '</pTotTribSN></totTrib>'
      : '<totTrib><indTotTrib>0</indTotTrib></totTrib>';
    // Leiaute do Emissor Nacional (NT 009): finNFSe (0 = NFS-e regular) fica logo apos tpEmit, obrigatorio, e sai do grupo IBSCBS.
    const ibsCbsBlock = ibsCbs.enabled
      ? `<IBSCBS>${withFinNFSe ? '' : '<finNFSe>' + ibsCbs.purpose + '</finNFSe>'}<indFinal>${ibsCbs.finalConsumer}</indFinal><cIndOp>${ibsCbs.operationIndicator}</cIndOp><indDest>${ibsCbs.destinationIndicator || '0'}</indDest><valores><trib><gIBSCBS><CST>${ibsCbs.cst}</CST><cClassTrib>${ibsCbs.taxClassification}</cClassTrib></gIBSCBS></trib></valores></IBSCBS>`
      : '';

    return `<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infDPS Id="${idDps}"><tpAmb>${config.environment}</tpAmb><dhEmi>${dhEmi}</dhEmi><verAplic>VGON-ERP-1.0</verAplic><serie>${config.nfseSeries}</serie><nDPS>${config.nfseNextNumber}</nDPS><dCompet>${dCompet}</dCompet><tpEmit>1</tpEmit>${withFinNFSe ? '<finNFSe>0</finNFSe>' : ''}<cLocEmi>${config.cityCode}</cLocEmi><prest><CNPJ>${cnpj}</CNPJ>${imTag}<regTrib><opSimpNac>${opSimpNac}</opSimpNac>${opSimpNac === '3' ? '<regApTribSN>1</regApTribSN>' : ''}<regEspTrib>0</regEspTrib></regTrib></prest><toma>${recipientDoc.length === 14 ? '<CNPJ>' + recipientDoc + '</CNPJ>' : '<CPF>' + recipientDoc.padStart(11, '0') + '</CPF>'}<xNome>${this.escapeXml(invoice.recipientName || '')}</xNome>${tomaEndBlock}${tomaEmailBlock}</toma><serv><locPrest><cLocPrestacao>${config.cityCode}</cLocPrestacao></locPrest><cServ><cTribNac>${codTribNac}</cTribNac><xDescServ>${this.escapeXml(serviceData?.discriminacao || 'Servicos de informatica')}</xDescServ></cServ></serv><valores><vServPrest><vServ>${valor}</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>${issRetentionType}</tpRetISSQN>${pAliqTag}</tribMun>${pisCofinsBlock}${totTribTag}</trib></valores>${ibsCbsBlock}</infDPS></DPS>`;
  }

  private escapeXml(value: string): string {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }

  private buildCancelEventXml(invoice: Invoice, cnpj: string, reason: string, tpAmb: number): string {
    const now = new Date();
    const brDate = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const dhEvento = `${brDate.getUTCFullYear()}-${pad(brDate.getUTCMonth()+1)}-${pad(brDate.getUTCDate())}T${pad(brDate.getUTCHours())}:${pad(brDate.getUTCMinutes())}:${pad(brDate.getUTCSeconds())}-03:00`;
    // TSIdPedRegEvt: PRE + chNFSe(50) + tpEvento(6) = 59 chars (pattern: PRE[0-9]{56})
    const chNFSe = (invoice.accessKey || '').replace(/\D/g, '').slice(0, 50);
    const eventId = 'PRE' + chNFSe + '101101';
    return `<pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infPedReg Id="${eventId}"><tpAmb>${tpAmb}</tpAmb><verAplic>VGON-ERP-1.0</verAplic><dhEvento>${dhEvento}</dhEvento><CNPJAutor>${cnpj}</CNPJAutor><chNFSe>${chNFSe}</chNFSe><e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>9</cMotivo><xMotivo>${reason}</xMotivo></e101101></infPedReg></pedRegEvento>`;
  }

  private async signCancelXml(xml: string, certId: string): Promise<string> {
    const { pfx, password } = await this.certificateService.getPfxBuffer(certId);

    const asn1 = forge.asn1.fromDer(pfx.toString('binary'));
    const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, password);

    const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag });
    const keyBag = keyBags[forge.pki.oids.pkcs8ShroudedKeyBag];
    if (!keyBag || keyBag.length === 0) throw new BadRequestException('Chave privada nao encontrada no certificado');
    const privateKeyPem = forge.pki.privateKeyToPem(keyBag[0].key);

    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
    const certBag = certBags[forge.pki.oids.certBag];
    if (!certBag || certBag.length === 0) throw new BadRequestException('Certificado nao encontrado no PFX');
    const certPem = forge.pki.certificateToPem(certBag[0].cert);

    let cleanXml = xml.replace(/>\s+</g, '><').replace(/\n/g, '').replace(/\r/g, '').trim();
    cleanXml = cleanXml.replace(/<\?xml[^?]*\?>/g, '').trim();

    const idMatch = cleanXml.match(/Id="([^"]+)"/);
    const refId = idMatch ? idMatch[1] : '';

    const certBase64 = certPem.replace(/-----BEGIN CERTIFICATE-----/g, '').replace(/-----END CERTIFICATE-----/g, '').replace(/\s/g, '');

    const sig = new SignedXml({
      privateKey: privateKeyPem,
      canonicalizationAlgorithm: 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
      signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
      getKeyInfoContent: () => `<X509Data><X509Certificate>${certBase64}</X509Certificate></X509Data>`,
    } as any);

    sig.addReference({
      xpath: `//*[@Id='${refId}']`,
      digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
      transforms: [
        'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
        'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
      ],
    });

    sig.computeSignature(cleanXml, {
      prefix: '',
      location: { reference: `//*[local-name()='infPedReg']`, action: 'after' },
    });

    let result = sig.getSignedXml();
    result = result.replace(/<\?xml[^?]*\?>/g, '').trim();

    this.logger.log('Cancel XML final (primeiros 500): ' + result.substring(0, 500));
    return result;
  }

  private apiRequest(url: string, method: string, body: any, agent: any, opts: { label?: string; binary?: boolean } = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      const urlObj = new URL(url);
      const options: any = {
        hostname: urlObj.hostname,
        path: urlObj.pathname + urlObj.search,
        method,
        agent,
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
      };

      const req = https.request(options, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          const okStatus = (res.statusCode || 500) >= 200 && (res.statusCode || 500) < 300;
          if (opts.binary && okStatus) { resolve(raw); return; }
          const data = raw.toString('utf-8');
          let parsed: any;
          try { parsed = data ? JSON.parse(data) : {}; }
          catch { parsed = { raw: data }; }

          if ((res.statusCode || 500) < 200 || (res.statusCode || 500) >= 300) {
            // A API devolve a lista de erros com nomes/caixa diferentes conforme o endpoint (erros, erro, Erros...).
            const errorList = [parsed?.erros, parsed?.erro, parsed?.Erros, parsed?.Erro, parsed?.errors].find((list: any) => Array.isArray(list) && list.length) as any[] | undefined;
            const pick = (e: any, ...keys: string[]) => { for (const key of keys) if (e?.[key]) return String(e[key]); return ''; };
            const apiErrors = errorList
              ? errorList.map((e: any) => { const code = pick(e, 'codigo', 'Codigo'); const text = pick(e, 'descricao', 'Descricao', 'mensagem', 'Mensagem') || (typeof e === 'string' ? e : ''); const extra = pick(e, 'complemento', 'Complemento'); return (code ? code + ': ' : '') + text + (extra ? ' (' + extra + ')' : ''); }).join('; ')
              : '';
            // Sem formato conhecido, mostra o corpo bruto para o motivo nunca ficar escondido atras de "HTTP 400".
            const rawBody = data && data.trim() ? data.trim().slice(0, 800) : '';
            this.logger.warn(`${opts.label || 'Cidade360'} ${res.statusCode} em ${method} ${urlObj.pathname}: ${rawBody || '(corpo vazio)'}`);
            const detail = apiErrors || parsed?.detail || parsed?.message || parsed?.title || rawBody || `HTTP ${res.statusCode} (corpo vazio)`;
            reject(new Error(`${opts.label || 'Cidade360'} respondeu ${res.statusCode}: ${detail}`));
            return;
          }
          resolve(parsed);
        });
      });

      req.on('error', reject);
      if (body) {
        const bodyStr = JSON.stringify(body);
        req.setHeader('Content-Length', Buffer.byteLength(bodyStr));
        req.write(bodyStr);
      }
      req.end();
    });
  }

  private async getBaseUrl(config: FiscalConfig): Promise<string> {
    if (!config) throw new BadRequestException('Configuracao fiscal nao encontrada');
    let configuredUrl = config.environment === 1
      ? (config.nfseApiUrl || process.env.CIDADE360_API_URL)
      : (config.nfseTestUrl || process.env.CIDADE360_TEST_API_URL);

    // Se o tenant não preencheu a URL manualmente, cai para o catálogo de municípios da
    // plataforma (cadastrado pelo super admin) usando o código IBGE já configurado.
    if (!configuredUrl && config.cityCode) {
      const municipality = await this.municipalitiesService.findByIbgeCode(config.cityCode);
      if (municipality && municipality.status !== 'nao_suportado') {
        configuredUrl = config.environment === 1 ? municipality.nfseApiUrl : (municipality.nfseTestUrl || municipality.nfseApiUrl);
      }
    }

    if (!configuredUrl) {
      throw new BadRequestException(`URL da API NFS-e (${config.environment === 1 ? 'producao' : 'homologacao'}) nao configurada. Preencha manualmente ou peça ao suporte para cadastrar o município no catálogo.`);
    }

    // A API do Cidade360 (inclusive a instancia de Contagem) so expoe rotas sob /NotaNacional/*
    // (confirmado no swagger do provedor) mesmo antes da obrigatoriedade do Ambiente Nacional
    // valer para optantes do Simples em 01/11/2026 (Resolucao CGSN 191/2026) — nao existe um
    // endpoint "municipal" alternativo para rotear, entao sempre usamos /NotaNacional aqui.
    // O que muda para o Simples Nacional nesse periodo de transicao e o conteudo do DPS
    // (ex.: opSimpNac), nao a URL da API.
    const normalized = configuredUrl.trim().replace(/\/+$/, '').replace(/\/NotaNacional$/i, '');
    return normalized + '/NotaNacional';
  }

  private normalizeStatusResponse(response: any, invoice: Invoice): any {
    const item = response?.lote?.[0] || response?.notas?.[0] || response?.nota || response;
    const rawStatus = String(
      item?.situacao || item?.status || item?.statusProcessamento || response?.situacao || response?.status || '',
    ).toUpperCase();
    const errors = item?.erros || response?.erros || [];
    const rejectionReason = Array.isArray(errors) && errors.length
      ? errors.map((error: any) => `${error.codigo || ''}${error.codigo ? ': ' : ''}${error.descricao || error.mensagem || ''}`).join('; ')
      : undefined;

    let status = invoice.status;
    if (/CANCEL/.test(rawStatus)) status = 'cancelada';
    else if (/SUCESSO|AUTORIZ|ATIVA|EMITIDA/.test(rawStatus)) status = 'autorizada';
    else if (/REJEIT|ERRO|NEGAD/.test(rawStatus)) status = 'rejeitada';
    else if (/PROCESS|PENDENTE|RECEBID/.test(rawStatus)) status = 'processando';

    return {
      configured: true,
      provider: 'cidade360',
      status,
      situacao: rawStatus || status,
      protocolo: response?.protocolo || item?.protocolo || invoice.protocolNumber,
      accessKey: item?.chaveAcesso || item?.chNFSe || invoice.accessKey,
      verificationCode: item?.codAutenticidade || item?.codigoVerificacao || invoice.verificationCode,
      rejectionReason,
      raw: response,
    };
  }
}
