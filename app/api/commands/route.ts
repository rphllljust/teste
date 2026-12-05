import { z } from 'zod';
import { database } from '../../../db/raw';
import {lockIdempotencyKey} from '../../../lib/api/transaction-idempotency';
import { ApiError, failure, fingerprint, jsonBody, requestContext, respond, type RequestContext, validDate } from '../../../lib/api/http';
import { transitions, parseAmount } from '../../../lib/domain/orders';
import { billApprovedMeasurement } from '../../../lib/application/billing';

const input = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  key: z.string().uuid(),
  command: z.enum(['authorize', 'start', 'complete', 'cancel', 'measure', 'approve_measurement', 'invoice']),
  description: z.string().trim().min(3).max(4000).optional(),
  amount: z.string().trim().regex(/^\d{1,10}(?:,\d{1,4})?$/).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  evidenceIds: z.array(z.string().uuid()).max(50).optional(),
}).strict();

function eventResult(id: string, type: string, rowVersion: number) {
  return { ok: true, id, resource: { type, id, rowVersion }, refreshPolicy: ['serviceOrders.worklist', 'serviceOrder.context', 'operation.workspace', 'finance.receivables'] };
}

export async function POST(request: Request) {
  let context: RequestContext | undefined;
  let replayed = false;
  try {
    context = requestContext(request, true);
    const parsed = input.safeParse(await jsonBody(request));
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_FAILED', 'Comando operacional inválido.');
    const p = parsed.data;
    if (p.dueDate && !validDate(p.dueDate)) throw new ApiError(400, 'VALIDATION_FAILED', 'Vencimento inválido.');
    if (p.command === 'measure' && (!p.description || !p.amount)) throw new ApiError(400, 'VALIDATION_FAILED', 'Descrição e valor da medição são obrigatórios.');
    if (p.command === 'invoice' && !p.dueDate) throw new ApiError(400, 'VALIDATION_FAILED', 'Vencimento da cobrança é obrigatório.');
    const amount = p.amount ? parseAmount(p.amount) : null;
    if (p.command === 'measure' && amount === null) throw new ApiError(400, 'VALIDATION_FAILED', 'Valor da medição inválido.');
    const requestHash = await fingerprint({ actor: context.actorId, scope: 'command', payload: p });

    if (p.command === 'invoice') {
      const billed = await billApprovedMeasurement(context, {
        measurementId: p.id,
        dueDate: p.dueDate!,
        commandKey: p.key,
        requestHash,
        expectedVersion: p.version,
      }) as { resource: Record<string, unknown>; replayed: boolean };
      const resource = billed.resource as Record<string, unknown>;
      const invoiceId = String(resource.invoiceId ?? resource.id ?? '');
      return respond({
        ...billed,
        resource: { ...resource, type: 'invoice', id: invoiceId },
      }, context, billed.replayed ? 200 : 201);
    }

    const result = await database().transaction(async query => {
      await lockIdempotencyKey(query,'order_events',p.key);
      const prior = await query('SELECT request_hash,result FROM order_events WHERE id=$1', [p.key]);
      if (prior.rows.length) {
        if (prior.rows[0].request_hash !== requestHash || !prior.rows[0].result) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Chave de comando já utilizada.');
        replayed = true;
        return JSON.parse(String(prior.rows[0].result)) as Record<string, unknown>;
      }

      if (['authorize', 'start', 'complete', 'cancel', 'measure'].includes(p.command)) {
        // Operational commands are tenant/owner scoped. Legacy ownerless rows
        // may remain readable for migration purposes, but they must never be
        // mutated by an authenticated actor.
        const rows = await query(`SELECT o.id,o.owner_id,o.status,o.version FROM service_orders o WHERE o.id=$1 AND (o.owner_id=$2 OR EXISTS (SELECT 1 FROM svc_needs n
 JOIN cisne_erp_owner_declarations d ON d.identity_actor_id=$2 AND d.identity_state='verified'
 JOIN enterprise_tenant_memberships m ON m.tenant_id=n.tenant_id AND m.actor_id=$2 AND m.role='owner' AND m.status='active'
 JOIN enterprise_tenants t ON t.id=n.tenant_id AND t.status='active'
 WHERE n.order_id=o.id)) FOR UPDATE OF o`, [p.id, context!.actorId]);
        if (!rows.rows.length) throw new ApiError(404, 'NOT_FOUND', 'Ordem de serviço não encontrada.');
        const order = rows.rows[0] as { id: string; owner_id: string | null; status: string; version: number };
        if (order.version !== p.version) throw new ApiError(409, 'VERSION_CONFLICT', 'A ordem mudou. Atualize o contexto.');
        if (['start','complete','cancel'].includes(p.command)) {
          // Linked work never bypasses need-side employee receipt, reviewed closure
          // or the auditable owner-controlled cancellation workflow.
          // Measure/invoice remain separate commands after an accepted closure.
          const delegated = await query('SELECT 1 FROM svc_needs WHERE order_id=$1 LIMIT 1',[p.id]);
          if (delegated.rows.length) throw new ApiError(409,'INVALID_STATE',
            'Esta OS tem fluxo próprio de recebimento, execução e aceite. Use o dossiê da necessidade.');
        }
        if (p.command === 'measure') {
          const delegated=await query('SELECT 1 FROM svc_needs WHERE order_id=$1 LIMIT 1',[p.id]);
          if(delegated.rows.length)throw new ApiError(409,'INVALID_STATE',
            'Esta OS exige medição vinculada ao relatório aceito e ao limite comercial da necessidade.');
          if (order.status !== 'completed') throw new ApiError(409, 'INVALID_STATE', 'A medição exige uma OS concluída.');
          const measurementId = crypto.randomUUID();
          const now = new Date().toISOString();
          const evidenceIds=[...new Set(p.evidenceIds??[])];
          if(evidenceIds.length!==1)
            throw new ApiError(400,'VALIDATION_FAILED','Cada medição deve estar vinculada a exatamente um apontamento de execução.');
          let executionId:string|null=null;
          if(evidenceIds.length){
            const evidence=await query(`SELECT e.id FROM execution_entries e
              WHERE e.order_id=$1 AND e.actor_id=$2 AND e.kind='report' AND e.id=ANY($3::text[])
                AND NOT EXISTS(SELECT 1 FROM execution_entries reversal WHERE reversal.reverses_id=e.id)
                AND NOT EXISTS(SELECT 1 FROM measurements m WHERE m.execution_entry_id=e.id)
              ORDER BY e.id FOR UPDATE`,[p.id,context!.actorId,evidenceIds]);
            if(evidence.rows.length!==evidenceIds.length)
              throw new ApiError(409,'EXECUTION_INVARIANT','Um ou mais apontamentos não pertencem à OS, foram anulados ou já estão vinculados. Atualize a origem.');
            executionId=String(evidence.rows[0].id);
          }
          await query('INSERT INTO measurements(id,order_id,execution_entry_id,description,amount,status,version,created_at) VALUES($1,$2,$3,$4,$5,\'draft\',1,$6)', [measurementId, p.id, executionId, p.description, amount, now]);
          await query('INSERT INTO order_events(id,order_id,command,version,created_at,actor_id,request_hash,target_id,result,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [p.key, p.id, p.command, order.version, now, context!.actorId, requestHash, measurementId, JSON.stringify(eventResult(measurementId, 'measurement', 1)), context!.correlationId]);
          return eventResult(measurementId, 'measurement', 1);
        }
        // A booked rental must be explicitly cancelled, or delivered and returned,
      // before OS completion. Otherwise OS auto-release would strand its contract
      // in an unreturned state with a false resource availability.
      if (p.command === 'complete' || p.command === 'cancel') {
        const openRentals = await query(
          "SELECT id FROM rental_jobs WHERE owner_id=$1 AND order_id=$2 AND status IN ('reserved','delivered') LIMIT 1 FOR UPDATE",
          [context!.actorId,p.id],
        );
        if (openRentals.rowCount)
          throw new ApiError(409,'RENTAL_RETURN_REQUIRED','Devolva ou cancele a locação antes de encerrar a OS.');
      }
        // Do not mark a transport OS complete and auto-release its vehicle and
      // driver while a scheduled or in-transit journey still exists.
      if (p.command==='complete'||p.command==='cancel') {
        const pending=await query(
          "SELECT id FROM transport_jobs WHERE owner_id=$1 AND order_id=$2 AND status IN ('scheduled','in_transit') LIMIT 1 FOR UPDATE",
          [context!.actorId,p.id],
        );
        if(pending.rowCount)throw new ApiError(409,'TRANSPORT_JOURNEY_INCOMPLETE',
          'Conclua ou cancele o transporte antes de encerrar a OS.');
      }
        // Do not terminally close an OS while procurement obligations for it
        // remain undecided. Creating/approving/converting a requisition must
        // acquire a SHARE lock on this same OS, so the ORDER FOR UPDATE held
        // above serializes all transitions without locking requisitions here.
        // Avoid an inverted requisition->OS lock order / deadlock.
        if(p.command==='complete'||p.command==='cancel'){
          const pendingPurchase=await query(
            "SELECT id FROM purchase_requisitions WHERE owner_id=$1 AND service_order_id=$2 AND status IN ('draft','approved') LIMIT 1",
            [context!.actorId,p.id],
          );
          if(pendingPurchase.rowCount)throw new ApiError(409,'PURCHASE_REQUISITIONS_PENDING',
            'Converta ou cancele as requisições pendentes antes de encerrar a OS.');
        }
        const transition = transitions[p.command];
        if (!transition || !transition.from.includes(order.status)) throw new ApiError(409, 'INVALID_STATE', 'A transição não é permitida para o estado atual.');
        const nextVersion = order.version + 1;
        const now = new Date().toISOString();
        await query('UPDATE service_orders SET status=$1,version=$2 WHERE id=$3 AND version=$4', [transition.to, nextVersion, p.id, p.version]);
        if (p.command === 'complete' || p.command === 'cancel') {
          // Close the resource booking in the same transaction as the OS
          // transition. The order row lock serializes this with new allocations.
          const allocations = await query(
            `SELECT id,row_version FROM resource_allocations
             WHERE order_id=$1 AND owner_id=$2 AND status='active'
             ORDER BY id FOR UPDATE`,
            [p.id, context!.actorId],
          );
          for (const allocation of allocations.rows as Array<{id:string;row_version:number}>) {
            const allocationId = String(allocation.id);
            const version = Number(allocation.row_version);
            const nextAllocationVersion = version + 1;
            const releaseKey = crypto.randomUUID();
            const releaseHash = await fingerprint({
              actor: context!.actorId, allocationId, command: 'release',
              source: 'service_order', sourceId: p.id, sourceCommand: p.command,
            });
            const releaseResult = {
              ok: true,
              resource: {type:'resourceAllocation',id:allocationId,rowVersion:nextAllocationVersion},
              source: {type:'serviceOrder',id:p.id,command:p.command},
              refreshPolicy: ['resource-planning','service-order'],
            };
            await query(
              `UPDATE resource_allocations SET status='released',row_version=$1
               WHERE id=$2 AND owner_id=$3 AND row_version=$4 AND status='active'`,
              [nextAllocationVersion,allocationId,context!.actorId,version],
            );
            await query(
              `INSERT INTO resource_allocation_events
               (id,allocation_id,owner_id,command,version,actor_id,request_hash,result,correlation_id,created_at)
               VALUES($1,$2,$3,'release',$4,$3,$5,$6,$7,$8)`,
              [releaseKey,allocationId,context!.actorId,nextAllocationVersion,releaseHash,
                JSON.stringify(releaseResult),context!.correlationId,now],
            );
          }
          // The service-order row is locked before any consumer may proceed.
          // Releasing unused material capacity does not change physical stock:
          // consumed quantity and append-only movement facts remain untouched.
          const remaining=await query(
            `SELECT id,item_id,quantity,consumed_quantity
               FROM inventory_reservations
               WHERE owner_id=$1 AND source_document_type='service-order'
                AND source_document_id=$2 AND status='reserved' AND quantity>consumed_quantity
               ORDER BY id FOR UPDATE`,[context!.actorId,p.id]);
          for(const reservation of remaining.rows as Array<{id:string;item_id:string;quantity:number;consumed_quantity:number}>){
            const released=Number(reservation.quantity)-Number(reservation.consumed_quantity);
            const updated=await query(
              "UPDATE inventory_reservations SET status='released' WHERE id=$1 AND owner_id=$2 AND status='reserved'",
              [reservation.id,context!.actorId],
            );
            if(updated.rowCount!==1)throw new ApiError(409,'RESERVATION_CONFLICT',
              'Reserva alterada durante o encerramento.');
            await query(
              `INSERT INTO inventory_reservation_closeout_events
               (id,owner_id,order_id,reservation_id,item_id,command_key,action,consumed_quantity_milli,
                released_quantity_milli,actor_id,correlation_id,created_at)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,$10,$11)`,
              [crypto.randomUUID(),context!.actorId,p.id,reservation.id,reservation.item_id,p.key,
                p.command==='complete'?'release_on_complete':'release_on_cancel',
                reservation.consumed_quantity,released,context!.correlationId,now],
            );
          }
        }
        const result = eventResult(p.id, 'serviceOrder', nextVersion);
        if (p.command === 'complete' || p.command === 'cancel')
          result.refreshPolicy.push('resource-planning','inventory.stockLedger');
        await query('INSERT INTO order_events(id,order_id,command,version,created_at,actor_id,request_hash,target_id,result,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [p.key, p.id, p.command, nextVersion, now, context!.actorId, requestHash, p.id, JSON.stringify(result), context!.correlationId]);
        return result;
      }

      const measurementRows = await query('SELECT m.id,m.order_id,m.amount,m.status,m.version,o.owner_id FROM measurements m JOIN service_orders o ON o.id=m.order_id WHERE m.id=$1 AND o.owner_id=$2 FOR UPDATE', [p.id, context!.actorId]);
      if (!measurementRows.rows.length) throw new ApiError(404, 'NOT_FOUND', 'Medição não encontrada.');
      const measurement = measurementRows.rows[0] as { id: string; order_id: string; amount: number; status: string; version: number; owner_id: string | null };
      if (measurement.version !== p.version) throw new ApiError(409, 'VERSION_CONFLICT', 'A medição mudou. Atualize o contexto.');
      const now = new Date().toISOString();
      if (p.command === 'approve_measurement') {
        const linked=await query('SELECT 1 FROM svc_measurement_links WHERE measurement_id=$1',[p.id]);
        if(linked.rows.length)throw new ApiError(409,'INVALID_STATE',
          'A medição desta necessidade requer aprovação independente de outro controlador no dossiê.');
        if (measurement.status !== 'draft') throw new ApiError(409, 'INVALID_STATE', 'Somente uma medição em rascunho pode ser aprovada.');
        await query('UPDATE measurements SET status=\'approved\',version=version+1 WHERE id=$1 AND version=$2', [p.id, p.version]);
        const result = eventResult(p.id, 'measurement', p.version + 1);
        await query('INSERT INTO order_events(id,order_id,command,version,created_at,actor_id,request_hash,target_id,result,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [p.key, measurement.order_id, p.command, p.version + 1, now, context!.actorId, requestHash, p.id, JSON.stringify(result), context!.correlationId]);
        return result;
      }
      throw new ApiError(400, 'VALIDATION_FAILED', 'Comando financeiro não suportado.');

    });
    return respond(result, context, replayed ? 200 : 201);
  } catch (error) {
    if(error && typeof error==='object' && 'code' in error &&
       (error as {code?:string}).code==='23514' &&
       'message' in error && String((error as {message?:unknown}).message).includes('CISNE_OS_WBS_PENDING'))
      return failure(new ApiError(409,'OS_WORK_PACKAGES_PENDING',
       'Conclua ou cancele as atividades da OS antes de encerrar o documento.'),context);
    return failure(error, context);
  }
}

