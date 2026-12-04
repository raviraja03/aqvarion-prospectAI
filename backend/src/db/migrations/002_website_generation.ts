import type { QueryInterface } from 'sequelize'

// Phase 3: website generations and their immutable version history.
export async function up(qi: QueryInterface) {
  await qi.sequelize.query(`
    CREATE TABLE website_generations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      prospect_id uuid NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      analysis_id uuid NOT NULL REFERENCES business_analyses(id) ON DELETE RESTRICT,
      created_by uuid REFERENCES users(id) ON DELETE SET NULL,
      template_id varchar(40) NOT NULL,
      status varchar(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','generating','ready','failed')),
      current_version_id uuid,
      error_code varchar(60),
      error_message text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    );
    CREATE INDEX website_generations_prospect_idx ON website_generations (prospect_id, created_at DESC);
    CREATE INDEX website_generations_status_idx ON website_generations (status);

    CREATE TABLE website_versions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      generation_id uuid NOT NULL REFERENCES website_generations(id) ON DELETE CASCADE,
      version_number integer NOT NULL,
      analysis_id uuid REFERENCES business_analyses(id) ON DELETE SET NULL,
      parent_version_id uuid REFERENCES website_versions(id) ON DELETE SET NULL,
      created_by uuid REFERENCES users(id) ON DELETE SET NULL,
      template_id varchar(40) NOT NULL,
      source varchar(30) NOT NULL CHECK (source IN ('generate','regenerate_website','regenerate_copy','regenerate_hero','regenerate_section','regenerate_theme','edit','restore')),
      scope jsonb NOT NULL DEFAULT '{}'::jsonb,
      status varchar(20) NOT NULL DEFAULT 'generating' CHECK (status IN ('generating','ready','failed')),
      config jsonb,
      user_edits jsonb NOT NULL DEFAULT '[]'::jsonb,
      quality_report jsonb,
      ai_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
      error_code varchar(60),
      error_message text,
      attempts integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT website_versions_number_uq UNIQUE (generation_id, version_number)
    );
    CREATE INDEX website_versions_status_idx ON website_versions (status);

    ALTER TABLE website_generations
      ADD CONSTRAINT website_generations_current_version_fk
      FOREIGN KEY (current_version_id) REFERENCES website_versions(id) ON DELETE SET NULL
      DEFERRABLE INITIALLY DEFERRED;

    ALTER TABLE prospect_assets ADD COLUMN attribution text;
    ALTER TABLE ai_generation_logs ADD COLUMN generation_id uuid;
    CREATE INDEX ai_logs_generation_idx ON ai_generation_logs (generation_id);
  `)
}

export async function down(qi: QueryInterface) {
  await qi.sequelize.query(`
    DROP INDEX IF EXISTS ai_logs_generation_idx;
    ALTER TABLE ai_generation_logs DROP COLUMN IF EXISTS generation_id;
    ALTER TABLE prospect_assets DROP COLUMN IF EXISTS attribution;
    ALTER TABLE website_generations DROP CONSTRAINT IF EXISTS website_generations_current_version_fk;
    DROP TABLE IF EXISTS website_versions, website_generations CASCADE;
  `)
}
