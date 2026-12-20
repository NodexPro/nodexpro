/**
 * Isolated Platform Owner intake fixture — presentation-free constants and files.
 * Reuses synthetic SHA-256 allowlist scanning. Not a live antivirus verdict.
 */
import { createHash } from 'node:crypto';
import {
  OWNER_INTAKE_FIXTURE_SCAN_KIND,
  parseOwnerFixtureAllowlist,
} from './client-secure-document-intake.pure.js';

export const START_OWNER_INTAKE_FIXTURE_COMMAND = 'start_owner_intake_fixture';
export const ACK_OWNER_INTAKE_FIXTURE_DOCUMENTS_COMMAND = 'ack_owner_intake_fixture_documents';
export const AUTHORIZE_CLIENT_SECURE_INTAKE_TEST_COMMAND = 'authorize_client_secure_intake_test';
export const REVOKE_CLIENT_SECURE_INTAKE_TEST_COMMAND = 'revoke_client_secure_intake_test';

export const OWNER_INTAKE_FIXTURE_ORG_NAME =
  '[TEST] NodexPro Owner Intake Fixture — NOT A REAL OFFICE';
export const OWNER_INTAKE_FIXTURE_CLIENT_NAME = '[TEST] Intake Client';
export const OWNER_INTAKE_FIXTURE_TAX_ID = '123456782';
export const OWNER_INTAKE_FIXTURE_TIMEZONE = 'Asia/Jerusalem';

export const OWNER_INTAKE_FIXTURE_PDF_BYTES = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n',
  'utf8',
);
export const OWNER_INTAKE_FIXTURE_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export const OWNER_INTAKE_FIXTURE_FILES = [
  {
    file_name: 'nodexpro-owner-intake-fixture.pdf',
    mime: 'application/pdf',
    bytes: OWNER_INTAKE_FIXTURE_PDF_BYTES,
    sha256: sha256Hex(OWNER_INTAKE_FIXTURE_PDF_BYTES),
  },
  {
    file_name: 'nodexpro-owner-intake-fixture.jpg',
    mime: 'image/jpeg',
    bytes: OWNER_INTAKE_FIXTURE_JPEG_BYTES,
    sha256: sha256Hex(OWNER_INTAKE_FIXTURE_JPEG_BYTES),
  },
] as const;

export function ownerIntakeFixtureAllowlist(envList?: string | null): string[] {
  const builtIn = OWNER_INTAKE_FIXTURE_FILES.map((file) => file.sha256);
  const extra = parseOwnerFixtureAllowlist(envList);
  return [...new Set([...builtIn, ...extra])];
}

export function isOwnerIntakeFixtureCommand(command: string): boolean {
  return command === START_OWNER_INTAKE_FIXTURE_COMMAND || command === ACK_OWNER_INTAKE_FIXTURE_DOCUMENTS_COMMAND;
}

export function jerusalemCalendarYear(nowMs: number = Date.now()): number {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: OWNER_INTAKE_FIXTURE_TIMEZONE, year: 'numeric' }).formatToParts(
    new Date(nowMs),
  );
  return Number(parts.find((part) => part.type === 'year')?.value);
}

export function ownerIntakeFixtureDisclaimer(): { he: string; en: string; ru: string } {
  return {
    he: 'מצב בדיקה ללקוח מורשה. זה אינו סריקת אנטי־וירוס אמיתית. הקבצים נבדקים רק מול רשימת SHA-256 מוכנה.',
    en: 'TEST MODE for an owner-authorized client. This is not a real antivirus scan. Files are checked only against a prepared SHA-256 allowlist.',
    ru: 'Тестовый режим для клиента, явно разрешённого владельцем. Это не проверка антивирусом. Файлы сверяются только с заранее заданным SHA-256 allowlist.',
  };
}

export { OWNER_INTAKE_FIXTURE_SCAN_KIND };
