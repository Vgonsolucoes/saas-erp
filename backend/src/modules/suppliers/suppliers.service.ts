import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThanOrEqual, In, DataSource, EntityManager } from 'typeorm';
import { Supplier } from './entities/supplier.entity';
import { Bill } from './entities/bill.entity';
import { insertWithTenant } from '../../common/tenant/tenant-scope';
import { todayInBrasilia } from '../../common/date';
import { FinancialMovement } from '../financial/entities/financial-movement.entity';
import { Purchase } from '../purchases/entities/purchase.entity';

@Injectable()
export class SuppliersService {
  constructor(
    @InjectRepository(Supplier) private supplierRepo: Repository<Supplier>,
    @InjectRepository(Bill) private billRepo: Repository<Bill>,
    private dataSource: DataSource,
  ) {}

  // ==================== SUPPLIERS ====================
  async createSupplier(dto: any): Promise<Supplier> {
    const supplier = this.supplierRepo.create(dto as Partial<Supplier>);
    return await this.supplierRepo.save(supplier as any) as unknown as Supplier;
  }

  async findAllSuppliers(): Promise<Supplier[]> {
    return this.supplierRepo.find({ order: { name: 'ASC' } });
  }

  async findOneSupplier(id: string): Promise<Supplier> {
    const s = await this.supplierRepo.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Fornecedor não encontrado');
    return s;
  }

  async updateSupplier(id: string, dto: any): Promise<Supplier> {
    const s = await this.findOneSupplier(id);
    Object.assign(s, dto);
    return this.supplierRepo.save(s);
  }

  async removeSupplier(id: string): Promise<void> {
    const s = await this.findOneSupplier(id);
    await this.supplierRepo.softRemove(s);
  }

  // ==================== BILLS ====================
  async createBill(dto: any, userId: string): Promise<Bill | Bill[]> {
    const installments = dto.installments || 1;
    // Fornecedor/cliente ficam opcionais - permite lançar uma despesa/receita avulsa (ex: taxa
    // bancária, receita extra) sem precisar cadastrar um fornecedor ou cliente só pra isso.
    // String vazia (campo em branco no formulário) não é um uuid válido pro Postgres - normaliza
    // pra null antes de qualquer INSERT, senão a query falha com "invalid input syntax for type uuid".
    if (!dto.supplierId) dto.supplierId = null;
    if (!dto.customerId) dto.customerId = null;

    if (dto.isFixedCost) {
      // Custo fixo mensal: diferente de parcelamento (que divide um valor total em N partes),
      // aqui cada mês gera uma conta INDEPENDENTE com o valor cheio (ex: aluguel, internet) -
      // reaproveita o mesmo recurringGroupId só para agrupar visualmente as ocorrências.
      const months = Math.max(1, Math.min(Number(dto.recurringMonths) || 12, 60));
      const groupId = 'FIXED-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      const bills: Bill[] = [];
      for (let i = 0; i < months; i++) {
        const dueDate = new Date(dto.dueDate + 'T12:00:00');
        dueDate.setMonth(dueDate.getMonth() + i);
        const bill = this.billRepo.create({
          ...dto,
          value: Number(dto.value),
          dueDate: dueDate.toISOString().split('T')[0],
          installments: 1,
          installmentNumber: 1,
          recurringGroupId: groupId,
          isFixedCost: true,
          createdBy: userId,
        });
        const saved = await this.billRepo.save(bill as any) as unknown as Bill;
        bills.push(saved);
      }
      return bills;
    }

    if (installments > 1) {
      // Parcelamento
      const groupId = 'BILL-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      const baseValue = Math.floor((Number(dto.value) / installments) * 100) / 100;
      const bills: Bill[] = [];
      let totalDistributed = 0;

      for (let i = 1; i <= installments; i++) {
        const dueDate = new Date(dto.dueDate + 'T12:00:00');
        dueDate.setMonth(dueDate.getMonth() + (i - 1));
        const value = i === installments ? Number(dto.value) - totalDistributed : baseValue;
        totalDistributed += value;

        const bill = this.billRepo.create({
          ...dto,
          value: Number(value.toFixed(2)),
          dueDate: dueDate.toISOString().split('T')[0],
          installments,
          installmentNumber: i,
          recurringGroupId: groupId,
          createdBy: userId,
        });
        const saved = await this.billRepo.save(bill as any) as unknown as Bill;
        bills.push(saved);
      }
      return bills;
    }

    const bill = this.billRepo.create({ ...dto, createdBy: userId });
    return this.billRepo.save(bill);
  }

  async findAllBills(filters?: { status?: string; supplierId?: string; customerId?: string; type?: string; startDate?: string; endDate?: string; category?: string }): Promise<Bill[]> {
    const qb = this.billRepo.createQueryBuilder('bill')
      .leftJoinAndSelect('bill.supplier', 'supplier')
      .leftJoinAndSelect('bill.customer', 'customer')
      .orderBy('bill.dueDate', 'ASC');

    if (filters?.status) qb.andWhere('bill.status = :status', { status: filters.status });
    if (filters?.supplierId) qb.andWhere('bill.supplierId = :supplierId', { supplierId: filters.supplierId });
    if (filters?.customerId) qb.andWhere('bill.customerId = :customerId', { customerId: filters.customerId });
    if (filters?.type) qb.andWhere('bill.type = :type', { type: filters.type });
    if (filters?.startDate) qb.andWhere('bill.dueDate >= :startDate', { startDate: filters.startDate });
    if (filters?.endDate) qb.andWhere('bill.dueDate <= :endDate', { endDate: filters.endDate });
    if (filters?.category) qb.andWhere('bill.category = :category', { category: filters.category });

    return qb.getMany();
  }

  async findOneBill(id: string): Promise<Bill> {
    const b = await this.billRepo.findOne({ where: { id }, relations: ['supplier'] });
    if (!b) throw new NotFoundException('Conta não encontrada');
    return b;
  }

  async updateBill(id: string, dto: any, userId?: string): Promise<Bill> {
    return this.dataSource.transaction(async manager => {
      const repo = manager.getRepository(Bill);
      const bill = await repo.findOne({where:{id},lock:{mode:'pessimistic_write'}});
      if (!bill) throw new NotFoundException('Conta não encontrada');
      if ('supplierId' in dto && !dto.supplierId) dto.supplierId = null;
      if ('customerId' in dto && !dto.customerId) dto.customerId = null;
      // Conta com pagamento registrado: o que define o pagamento (status, valor pago, data) só muda
      // pelas rotas de baixa/reversão, nunca pelo corpo livre desta rota.
      const hasPayment = ['pago', 'parcial'].includes(bill.status);
      const newValue = 'value' in dto ? Math.round(Number(dto.value) * 100) / 100 : Number(bill.value);
      const valueChanged = Math.abs(newValue - Number(bill.value)) > 0.004;
      if (hasPayment) {
        for (const key of ['value', 'paidValue', 'paidAt', 'status', 'type', 'installments', 'installmentNumber', 'tenantId', 'purchaseId']) delete dto[key];
      }
      Object.assign(bill, dto);
      if (hasPayment && valueChanged) {
        if (bill.type === 'receber') throw new BadRequestException('O valor de uma conta a receber já recebida não pode ser alterado. Use "Reverter pagamento" e receba de novo com o valor certo.');
        if (!Number.isFinite(newValue) || newValue <= 0) throw new BadRequestException('Valor inválido');
        await this.changePaidBillValue(manager, bill, newValue, userId);
      }
      const saved = await repo.save(bill);
      await this.syncPurchaseForecast(manager, saved);
      if (hasPayment && valueChanged) await this.refreshPurchaseFinancialStatus(manager, saved);
      return saved;
    });
  }

  // Troca o valor de um débito que já tem pagamento. O lançamento de caixa de uma baixa é imutável no
  // banco, então a correção é feita como no fluxo manual ("Reverter pagamento" e pagar de novo):
  //  - conta paga: estorna todas as baixas e registra uma única baixa nova com o valor novo;
  //  - conta parcial: só muda o valor da conta (o que já foi pago continua igual) e recalcula o status.
  // Estorno e nova baixa entram com a data de hoje, como a reversão manual: assim a correção também
  // funciona quando o mês do pagamento original já foi fechado.
  private async changePaidBillValue(manager: EntityManager, bill: Bill, newValue: number, userId?: string) {
    const oldValue = Number(bill.value);
    const paidValue = Math.round(Number(bill.paidValue || 0) * 100) / 100;
    if (bill.status === 'parcial') {
      if (newValue + 0.004 < paidValue) throw new BadRequestException(`O novo valor não pode ser menor que o já pago (${paidValue.toFixed(2)}). Reverta o pagamento antes.`);
      bill.value = newValue;
      bill.status = paidValue + 0.004 >= newValue ? 'pago' : 'parcial';
      return;
    }

    const today = todayInBrasilia();
    const payments = await manager.query(`SELECT id, value, payment_method, paid_at FROM bill_payments WHERE bill_id=$1 ORDER BY paid_at, id`, [bill.id]);
    // Sem registro de baixa não há o que estornar: lançar a nova baixa duplicaria a despesa no caixa.
    if (!payments.length) throw new BadRequestException('Esta conta está como paga, mas não tem registro de pagamento para corrigir. Ajuste o caixa manualmente.');
    for (const payment of payments) {
      const movement = await manager.query(
        `SELECT id, category, payment_method FROM financial_movements WHERE reference_type='bill_payment' AND reference_id=$1 LIMIT 1`, [payment.id]);
      if (movement[0]) {
        await insertWithTenant(manager, `INSERT INTO financial_movements (type, category, description, value, date, bill_id, reference_id, reference_type, payment_method, is_forecast, created_by)
           VALUES ('estorno', $1, $2, $3, $4, $5, $6, 'bill_payment_reversal', $7, false, $8) RETURNING id`,
          [movement[0].category || 'outros', `Correção de valor: ${bill.description || 'Conta'} (de ${oldValue.toFixed(2)} para ${newValue.toFixed(2)})`,
            Number(payment.value), today, bill.id, movement[0].id, movement[0].payment_method || null, userId || null]);
      }
      await manager.query(`DELETE FROM bill_payments WHERE id=$1`, [payment.id]);
    }

    const paymentMethod = bill.paymentMethod || payments[payments.length - 1]?.payment_method || null;
    const inserted = await manager.query(
      'INSERT INTO bill_payments (bill_id,value,payment_method,paid_at) VALUES ($1,$2,$3,$4) RETURNING id',
      [bill.id, newValue, paymentMethod, bill.paidAt || new Date()]);
    await insertWithTenant(manager, `INSERT INTO financial_movements (type, category, description, value, date, bill_id, reference_id, reference_type, payment_method, is_forecast, idempotency_key, created_by)
       VALUES ('despesa', $1, $2, $3, $4, $5, $6, 'bill_payment', $7, false, $8, $9) RETURNING id`,
      [bill.category || 'outros', `Pgto: ${bill.description || 'Conta a pagar'}${bill.installments > 1 ? ` (${bill.installmentNumber}/${bill.installments})` : ''} - valor corrigido`,
        newValue, today, bill.id, inserted[0].id, paymentMethod, `bill-payment-${inserted[0].id}-${Date.now()}`, userId || null]);

    bill.value = newValue;
    bill.paidValue = newValue;
    bill.status = 'pago';
  }

  private async refreshPurchaseFinancialStatus(manager: EntityManager, bill: Bill) {
    if (!bill.purchaseId) return;
    const allBills = await manager.query('SELECT status FROM bills WHERE purchase_id = $1 AND archived_at IS NULL', [bill.purchaseId]);
    const allPaid = allBills.every((b: any) => b.status === 'pago');
    const somePaid = allBills.some((b: any) => ['pago', 'parcial'].includes(b.status));
    await manager.query('UPDATE purchases SET financial_status = $1 WHERE id = $2', [allPaid ? 'paid' : somePaid ? 'partially_paid' : 'generated', bill.purchaseId]);
  }

  private async syncPurchaseForecast(manager: EntityManager, bill: Bill) {
    if (!bill.purchaseId || bill.type === 'receber') return;
    const repo = manager.getRepository(FinancialMovement);
    const forecasts = await repo.find({where:{billId:bill.id,isForecast:true},order:{createdAt:'ASC'}});
    const remaining = Math.round((Number(bill.value)-Number(bill.paidValue || 0))*100)/100;
    if (remaining <= 0 || ['pago','cancelado'].includes(bill.status)) { if (forecasts.length) await repo.remove(forecasts); return; }
    const forecast = forecasts[0] || repo.create({tenantId:bill.tenantId,type:'despesa',category:bill.category || 'compra_mercadoria',
      billId:bill.id,referenceId:bill.purchaseId,referenceType:'purchase',isForecast:true,
      competenceDate:(await manager.getRepository(Purchase).findOne({where:{id:bill.purchaseId}}))?.competenceDate,
      idempotencyKey:`purchase-bill-forecast-${bill.purchaseId}-${bill.installmentNumber}`,createdBy:bill.createdBy});
    forecast.description=bill.description; forecast.value=remaining; forecast.date=bill.dueDate;
    forecast.dueDate=bill.dueDate; forecast.paymentMethod=bill.paymentMethod;
    await repo.save(forecast);
    if (forecasts.length>1) await repo.remove(forecasts.slice(1));
  }

  async payBill(id: string, paymentData?: { paymentMethod?: string; paidValue?: number }, idempotencyKey?: string): Promise<Bill> {
    return this.dataSource.transaction(async manager => {
      if (idempotencyKey) {
        const existing = await manager.query('SELECT bill_id FROM bill_payments WHERE idempotency_key=$1', [idempotencyKey]);
        if (existing[0]) return manager.getRepository(Bill).findOne({ where: { id: existing[0].bill_id } }) as Promise<Bill>;
      }
      const repo = manager.getRepository(Bill);
      const bill = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!bill) throw new NotFoundException('Conta não encontrada');
      if (['pago','cancelado'].includes(bill.status)) throw new BadRequestException('Conta não aceita nova baixa');
      const remaining = Math.round((Number(bill.value) - Number(bill.paidValue || 0)) * 100) / 100;
      const paidValue = Math.round(Number(paymentData?.paidValue ?? remaining) * 100) / 100;
      if (!Number.isFinite(paidValue) || paidValue <= 0 || paidValue > remaining) throw new BadRequestException('Valor de pagamento inválido');
      bill.paidValue = Math.round((Number(bill.paidValue || 0) + paidValue) * 100) / 100;
      bill.paidAt = new Date();
      bill.status = Number(bill.paidValue) >= Number(bill.value) ? 'pago' : 'parcial';
      if (paymentData?.paymentMethod) bill.paymentMethod = paymentData.paymentMethod;
      const saved = await repo.save(bill);
      await this.syncPurchaseForecast(manager, saved);

      // Insert bill_payment record
      const paymentResult = await manager.query(
        'INSERT INTO bill_payments (bill_id,value,payment_method,idempotency_key,paid_at) VALUES ($1,$2,$3,$4,now()) RETURNING id',
        [id, paidValue, paymentData?.paymentMethod || bill.paymentMethod || null, idempotencyKey || null]
      );
      const billPaymentId = paymentResult[0]?.id;

      // Create realized financial_movement for this payment
      const movIdempotencyKey = `bill-payment-${billPaymentId || id}-${Date.now()}`;
      const existingMov = await manager.query('SELECT id FROM financial_movements WHERE idempotency_key=$1', [movIdempotencyKey]);
      if (!existingMov[0]) {
        const today = todayInBrasilia();
        const isReceivable = bill.type === 'receber';
        const insertedMovement = await insertWithTenant(manager, `INSERT INTO financial_movements (type, category, description, value, date, bill_id, reference_id, reference_type, payment_method, is_forecast, idempotency_key, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'bill_payment', $8, false, $9, $10) RETURNING id`,
          [
            isReceivable ? 'receita' : 'despesa',
            bill.category || 'outros',
            `${isReceivable ? 'Receb' : 'Pgto'}: ${bill.description || (isReceivable ? 'Conta a receber' : 'Conta a pagar')}${bill.installments > 1 ? ` (${bill.installmentNumber}/${bill.installments})` : ''}`,
            paidValue,
            today,
            id,
            billPaymentId,
            paymentData?.paymentMethod || bill.paymentMethod || null,
            movIdempotencyKey,
            null,
          ]
        );
      }

      // Update purchase financial_status if linked
      if (bill.purchaseId) {
        const allBills = await manager.query(
          'SELECT status FROM bills WHERE purchase_id = $1 AND archived_at IS NULL', [bill.purchaseId]
        );
        const allPaid = allBills.every((b: any) => b.status === 'pago');
        const somePaid = allBills.some((b: any) => ['pago', 'parcial'].includes(b.status));
        const newStatus = allPaid ? 'paid' : somePaid ? 'partially_paid' : 'generated';
        await manager.query('UPDATE purchases SET financial_status = $1 WHERE id = $2', [newStatus, bill.purchaseId]);
      }

      return saved;
    });
  }

  // Desfaz a ÚLTIMA baixa de uma conta (pago/parcial) - permite corrigir um pagamento lançado com
  // valor errado (ex: pagou com juros e o valor não bateu com o previsto) sem precisar excluir a
  // conta inteira. Antes, depois de "pago" a única ação disponível era excluir.
  async revertLastPayment(id: string, reason: string, userId: string): Promise<Bill> {
    if (!reason?.trim()) throw new BadRequestException('Motivo da reversão obrigatório');
    return this.dataSource.transaction(async manager => {
      const repo = manager.getRepository(Bill);
      const bill = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!bill) throw new NotFoundException('Conta não encontrada');
      if (!['pago', 'parcial'].includes(bill.status)) throw new BadRequestException('Esta conta não tem pagamento para reverter');

      const lastPayment = await manager.query(
        `SELECT id, value FROM bill_payments WHERE bill_id=$1 ORDER BY paid_at DESC, created_at DESC LIMIT 1`,
        [id],
      );
      if (!lastPayment[0]) throw new BadRequestException('Nenhum pagamento encontrado para reverter');
      const revertedValue = Number(lastPayment[0].value);

      bill.paidValue = Math.max(0, Math.round((Number(bill.paidValue) - revertedValue) * 100) / 100);
      bill.status = bill.paidValue <= 0 ? 'pendente' : bill.paidValue + 0.001 >= Number(bill.value) ? 'pago' : 'parcial';
      bill.paidAt = bill.status === 'pago' ? bill.paidAt : null;
      const saved = await repo.save(bill);

      await manager.query(`DELETE FROM bill_payments WHERE id=$1`, [lastPayment[0].id]);
      await this.syncPurchaseForecast(manager, saved);

      const movement = await manager.query(
        `SELECT id, category, payment_method FROM financial_movements WHERE reference_type='bill_payment' AND reference_id=$1 LIMIT 1`,
        [lastPayment[0].id],
      );
      if (movement[0]) {
        const isReceivable = bill.type === 'receber';
        const insertedReversal = await insertWithTenant(manager, `INSERT INTO financial_movements (type, category, description, value, date, bill_id, reference_id, reference_type, payment_method, is_forecast, created_by)
           VALUES ('estorno', $1, $2, $3, $4, $5, $6, 'bill_payment_reversal', $7, false, $8) RETURNING id`,
          [
            movement[0].category || 'outros',
            `Reversão de pagamento: ${bill.description || 'Conta'} - ${reason.trim()}`,
            revertedValue,
            new Date().toISOString().split('T')[0],
            id,
            movement[0].id,
            movement[0].payment_method || null,
            userId || null,
          ],
        );
      }

      if (bill.purchaseId) {
        const allBills = await manager.query('SELECT status FROM bills WHERE purchase_id = $1 AND archived_at IS NULL', [bill.purchaseId]);
        const allPaid = allBills.every((b: any) => b.status === 'pago');
        const somePaid = allBills.some((b: any) => ['pago', 'parcial'].includes(b.status));
        await manager.query('UPDATE purchases SET financial_status = $1 WHERE id = $2', [allPaid ? 'paid' : somePaid ? 'partially_paid' : 'generated', bill.purchaseId]);
      }

      return saved;
    });
  }

  async cancelBill(id: string): Promise<Bill> {
    return this.updateBill(id, {status:'cancelado'});
  }

  async removeBill(id: string): Promise<void> {
    await this.dataSource.transaction(async manager => {
      const repo = manager.getRepository(Bill);
      const bill = await repo.findOne({where:{id},lock:{mode:'pessimistic_write'}});
      if (!bill) throw new NotFoundException('Conta não encontrada');
      await manager.getRepository(FinancialMovement).delete({billId:bill.id,isForecast:true});
      await repo.softRemove(bill);
    });
  }

  // Alerts: bills due in next N days
  async getAlerts(days = 7): Promise<{ overdue: Bill[]; upcoming: Bill[] }> {
    const today = todayInBrasilia();
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + days);
    const futureDateStr = futureDate.toISOString().split('T')[0];

    const overdue = await this.billRepo.find({
      where: { type: 'pagar', status: In(['pendente', 'vencido']), dueDate: LessThanOrEqual(today) },
      relations: ['supplier'],
      order: { dueDate: 'ASC' },
    });

    // Mark as overdue
    for (const bill of overdue) {
      if (bill.status === 'pendente') {
        bill.status = 'vencido';
        await this.billRepo.save(bill);
      }
    }

    const upcoming = await this.billRepo.createQueryBuilder('bill')
      .leftJoinAndSelect('bill.supplier', 'supplier')
      .where('bill.type = :type', { type: 'pagar' })
      .andWhere('bill.status = :status', { status: 'pendente' })
      .andWhere('bill.dueDate > :today', { today })
      .andWhere('bill.dueDate <= :future', { future: futureDateStr })
      .orderBy('bill.dueDate', 'ASC')
      .getMany();

    return { overdue, upcoming };
  }

  // Report by supplier
  async getReportBySupplier(startDate?: string, endDate?: string): Promise<any[]> {
    let query = this.billRepo.createQueryBuilder('bill')
      .leftJoin('bill.supplier', 'supplier')
      .where('bill.type = :type', { type: 'pagar' })
      .select('supplier.id', 'supplierId')
      .addSelect('supplier.name', 'supplierName')
      .addSelect('COUNT(bill.id)', 'totalBills')
      .addSelect('SUM(bill.value)', 'totalValue')
      .addSelect('SUM(CASE WHEN bill.status = \'pago\' THEN bill.value WHEN bill.status = \'parcial\' THEN bill.paid_value ELSE 0 END)', 'totalPaid')
      .addSelect('SUM(CASE WHEN bill.status IN (\'pendente\', \'vencido\', \'parcial\') THEN bill.value - bill.paid_value ELSE 0 END)', 'totalPending')
      .groupBy('supplier.id')
      .addGroupBy('supplier.name')
      .orderBy('SUM(bill.value)', 'DESC');

    if (startDate) query = query.andWhere('bill.dueDate >= :startDate', { startDate });
    if (endDate) query = query.andWhere('bill.dueDate <= :endDate', { endDate });

    return query.getRawMany();
  }

  // Dashboard summary
  async getSummary(): Promise<any> {
    const today = todayInBrasilia();
    const endOfMonth = new Date();
    endOfMonth.setMonth(endOfMonth.getMonth() + 1, 0);

    const all = await this.billRepo.find({ where: { type: 'pagar', status: In(['pendente', 'vencido', 'pago', 'parcial']) } });
    const overdue = all.filter(b => (b.status === 'pendente' || b.status === 'vencido') && b.dueDate <= today);
    const pending = all.filter(b => b.status === 'pendente' && b.dueDate > today);
    const paid = all.filter(b => b.status === 'pago');

    return {
      totalOverdue: overdue.reduce((s, b) => s + Number(b.value), 0),
      totalPending: pending.reduce((s, b) => s + Number(b.value), 0),
      totalPaid: paid.reduce((s, b) => s + Number(b.value), 0),
      qtdOverdue: overdue.length,
      qtdPending: pending.length,
      qtdPaid: paid.length,
    };
  }
}
