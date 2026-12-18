import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = path.join(process.cwd(), 'supabase', 'migrations');

function readMigration(file: string): string {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
}

describe('W2 migration safety contracts', () => {
  const schema = readMigration('0033_field_records.sql');
  const idempotency = readMigration('0034_field_record_idempotency.sql');
  const atomic = readMigration('0035_atomic_field_record_creation.sql');
  const authorization = readMigration('0036_partner_staff_authorization.sql');
  const permissions = readMigration('0037_field_record_write_permissions.sql');

  it('creates the field record schema with RLS, constraints and a private bucket', () => {
    expect(schema).toContain('CREATE TABLE IF NOT EXISTS public.field_records');
    expect(schema).toContain('REFERENCES public.farmers(id) ON DELETE CASCADE');
    expect(schema).toContain('REFERENCES public.farm_fields(id) ON DELETE CASCADE');
    expect(schema).toContain('field_records_consent_check');
    expect(schema).toContain('ALTER TABLE public.field_records ENABLE ROW LEVEL SECURITY');
    expect(schema).toContain('ALTER TABLE public.field_record_readings ENABLE ROW LEVEL SECURITY');
    expect(schema).toContain('ALTER TABLE public.field_record_photos ENABLE ROW LEVEL SECURITY');
    expect(schema).toContain("'field-record-evidence'");
    expect(schema).toMatch(/false,\s*10485760/);
    expect(schema).toContain('auth.uid()::text = (storage.foldername(name))[1]');
  });

  it('enforces idempotency without deleting existing records', () => {
    expect(idempotency).toContain('RAISE EXCEPTION');
    expect(idempotency).not.toMatch(/DELETE\s+FROM/i);
    expect(idempotency).toContain('field_records_farmer_client_record_uidx');
    expect(idempotency).toMatch(
      /CREATE UNIQUE INDEX[\s\S]*?ON public\.field_records \(farmer_id, client_record_id\)/,
    );
  });

  it('creates atomic RPCs that fail closed and are executable only by service_role', () => {
    for (const sql of [atomic, authorization]) {
      expect(sql).toContain('LANGUAGE plpgsql');
      expect(sql).toContain('SECURITY DEFINER');
      expect(sql).toContain('SET search_path = public');
      expect(sql).toContain('Affirmative farmer consent');
      expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.create_field_record_atomic');
      expect(sql).toContain('TO service_role');
      expect(sql).not.toMatch(/GRANT EXECUTE[\s\S]*?TO\s+(anon|authenticated)/i);
      expect(sql).not.toMatch(/\bPUBLIC\s*;/);
    }
  });

  it('derives ownership and validates staff assignment inside the database transaction', () => {
    expect(authorization).toContain('CREATE TABLE IF NOT EXISTS public.partners');
    expect(authorization).toContain('CREATE TABLE IF NOT EXISTS public.partner_staff');
    expect(authorization).toContain('CREATE TABLE IF NOT EXISTS public.field_staff_assignments');
    expect(authorization).toContain('SELECT f.farmer_id');
    expect(authorization).toContain('JOIN public.farms f ON f.id = ff.farm_id');
    expect(authorization).toContain('Active partner staff membership required');
    expect(authorization).toContain('Staff is not assigned to this field');
    expect(authorization).toContain('fsa.expires_at > now()');
    expect(authorization).toContain('ALTER TABLE public.partners ENABLE ROW LEVEL SECURITY');
    expect(authorization).toContain('ALTER TABLE public.partner_staff ENABLE ROW LEVEL SECURITY');
    expect(authorization).toContain(
      'ALTER TABLE public.field_staff_assignments ENABLE ROW LEVEL SECURITY',
    );
    expect(authorization).toContain('"field_records_partner_staff"');
    expect(authorization).toContain('"field_record_photos_partner_staff"');
  });

  it('blocks direct client writes while preserving service-role backend operations', () => {
    expect(permissions).toMatch(/REVOKE INSERT, UPDATE, DELETE[\s\S]*FROM PUBLIC, anon, authenticated/);
    expect(permissions).toMatch(/GRANT SELECT ON TABLE[\s\S]*TO authenticated/);
    expect(permissions).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE[\s\S]*TO service_role/);
    expect(permissions).not.toMatch(/GRANT (INSERT|UPDATE|DELETE)[\s\S]*TO (anon|authenticated)/);
    expect(permissions).toContain(
      'ON storage.objects FOR SELECT TO authenticated',
    );
    expect(permissions).not.toMatch(/ON storage\.objects FOR ALL TO authenticated/i);
  });
});
