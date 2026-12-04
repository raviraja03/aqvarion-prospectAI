import type { QueryInterface } from 'sequelize'

// Phase 4: review (approve / reject) of generated website versions.
export async function up(qi: QueryInterface) {
  await qi.sequelize.query(`
    ALTER TABLE website_versions
      ADD COLUMN approval_status varchar(12) NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected')),
      ADD COLUMN approved_at timestamptz,
      ADD COLUMN approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN rejected_at timestamptz,
      ADD COLUMN rejected_by uuid REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN rejection_reason text,
      ADD COLUMN live_checks jsonb;
    ALTER TABLE website_generations
      ADD COLUMN approved_version_id uuid REFERENCES website_versions(id) ON DELETE SET NULL,
      ADD COLUMN approved_at timestamptz;
    CREATE INDEX website_versions_approval_idx ON website_versions (approval_status);
  `)
}

export async function down(qi: QueryInterface) {
  await qi.sequelize.query(`
    DROP INDEX IF EXISTS website_versions_approval_idx;
    ALTER TABLE website_generations DROP COLUMN IF EXISTS approved_at, DROP COLUMN IF EXISTS approved_version_id;
    ALTER TABLE website_versions DROP COLUMN IF EXISTS live_checks, DROP COLUMN IF EXISTS rejection_reason, DROP COLUMN IF EXISTS rejected_by,
      DROP COLUMN IF EXISTS rejected_at, DROP COLUMN IF EXISTS approved_by, DROP COLUMN IF EXISTS approved_at, DROP COLUMN IF EXISTS approval_status;
  `)
}
