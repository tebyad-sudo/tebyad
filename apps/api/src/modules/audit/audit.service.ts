import { Global, Injectable, Module } from '@nestjs/common';
import { InjectDb, type Db } from '../../db/database.module.js';
import { auditLogs } from '../../db/schema/index.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface AuditEntry {
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

/**
 * Append-only audit trail for admin and money-affecting actions
 * (content edits, price changes, discount codes, manual grants, role changes).
 * Pass the transaction when the audited change runs inside one, so both commit together.
 */
@Injectable()
export class AuditService {
  constructor(@InjectDb() private readonly db: Db) {}

  async log(entry: AuditEntry, tx: Tx | Db = this.db): Promise<void> {
    await tx.insert(auditLogs).values({
      actorUserId: entry.actorUserId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      before: entry.before === undefined ? null : toJson(entry.before),
      after: entry.after === undefined ? null : toJson(entry.after),
      ip: entry.ip ?? null,
    });
  }
}

/** JSON-safe copy (bigint -> string, Date -> ISO). */
function toJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)));
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
