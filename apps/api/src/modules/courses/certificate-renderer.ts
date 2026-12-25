import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env.js';
import { InjectDb, type Db } from '../../db/database.module.js';
import { certificates, products, users } from '../../db/schema/index.js';
import { StorageProvider } from '../storage/storage.js';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const faDigits = (s: string) => s.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]!);

/** Certificate HTML (A4 landscape, RTL). The design is a placeholder until the owner provides one. */
export function certificateHtml(input: { holder: string; course: string; scorePercent: string; serial: string; issuedAt: Date }): string {
  const date = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'long' }).format(input.issuedAt);
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><style>
@page { size: A4 landscape; margin: 0 }
body { margin: 0; font-family: Vazirmatn, Tahoma, sans-serif; }
.page { box-sizing: border-box; width: 297mm; height: 210mm; padding: 24mm; border: 6mm solid #0f766e; text-align: center; }
h1 { font-size: 34pt; margin: 8mm 0 }
.name { font-size: 26pt; font-weight: bold; margin: 10mm 0 }
.meta { margin-top: 18mm; font-size: 12pt; color: #444 }
</style></head><body><div class="page">
<h1>گواهی پایان دوره</h1>
<p>بدین‌وسیله گواهی می‌شود</p>
<p class="name">${esc(input.holder)}</p>
<p>دوره «${esc(input.course)}» را با امتیاز ${esc(faDigits(input.scorePercent))}٪ با موفقیت به پایان رسانده است.</p>
<p class="meta">تاریخ صدور: ${esc(date)} — شماره گواهی: ${esc(input.serial)}<br>استعلام: طبیاد ← استعلام گواهی</p>
</div></body></html>`;
}

/**
 * PDF renderer behind an interface (architecture row 17: Gotenberg).
 * Without GOTENBERG_URL certificates are still issued (and verifiable by serial);
 * PDFs can be rendered later.
 */
export abstract class CertificateRenderer {
  abstract render(certificateId: string): Promise<void>;
}

@Injectable()
export class GotenbergCertificateRenderer extends CertificateRenderer {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly storage: StorageProvider,
  ) {
    super();
  }

  async render(certificateId: string): Promise<void> {
    if (!this.env.GOTENBERG_URL) return;
    const [row] = await this.db
      .select({ c: certificates, course: products.title, firstName: users.firstName, lastName: users.lastName })
      .from(certificates)
      .innerJoin(products, eq(products.id, certificates.courseId))
      .innerJoin(users, eq(users.id, certificates.userId))
      .where(eq(certificates.id, certificateId));
    if (!row) throw new Error(`certificate ${certificateId} not found`);
    const html = certificateHtml({
      holder: `${row.firstName ?? ''} ${row.lastName ?? ''}`.trim() || '—',
      course: row.course,
      scorePercent: row.c.scorePercent,
      serial: row.c.serial,
      issuedAt: row.c.issuedAt,
    });
    const form = new FormData();
    form.append('files', new Blob([html], { type: 'text/html' }), 'index.html');
    form.append('landscape', 'true');
    form.append('printBackground', 'true');
    const res = await fetch(`${this.env.GOTENBERG_URL.replace(/\/$/, '')}/forms/chromium/convert/html`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`gotenberg ${res.status}`);
    const key = `certificates/${row.c.serial}.pdf`;
    await this.storage.put(key, new Uint8Array(await res.arrayBuffer()));
    await this.db.update(certificates).set({ pdfPath: key }).where(eq(certificates.id, certificateId));
  }
}
