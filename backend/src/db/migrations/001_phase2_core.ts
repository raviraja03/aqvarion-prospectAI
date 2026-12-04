import type { QueryInterface } from 'sequelize'

// Phase 2 core tables. Remaining Phase 0 tables (projects, versions, templates, demos,
// CRM, outreach) are added by later migrations when their phase ships.
export async function up(qi: QueryInterface) {
  await qi.sequelize.query(`
    CREATE TABLE users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email varchar(255) NOT NULL,
      password_hash varchar(255) NOT NULL,
      name varchar(120) NOT NULL,
      role varchar(20) NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member','viewer')),
      is_active boolean NOT NULL DEFAULT true,
      last_login_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    );
    CREATE UNIQUE INDEX users_email_uq ON users (lower(email)) WHERE deleted_at IS NULL;

    CREATE TABLE prospects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
      source_type varchar(30) NOT NULL CHECK (source_type IN ('instagram','website_redesign')),
      business_name varchar(200),
      instagram_url text,
      instagram_handle varchar(60),
      website_url text,
      website_host varchar(255),
      category varchar(120),
      manual_details jsonb NOT NULL DEFAULT '{}'::jsonb,
      pipeline_stage varchar(30) NOT NULL DEFAULT 'new',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    );
    CREATE INDEX prospects_owner_idx ON prospects (owner_id);
    CREATE INDEX prospects_stage_idx ON prospects (pipeline_stage);
    CREATE UNIQUE INDEX prospects_ig_handle_uq ON prospects (lower(instagram_handle))
      WHERE instagram_handle IS NOT NULL AND deleted_at IS NULL;
    CREATE UNIQUE INDEX prospects_website_host_uq ON prospects (lower(website_host))
      WHERE website_host IS NOT NULL AND deleted_at IS NULL;

    CREATE TABLE prospect_assets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      prospect_id uuid NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      kind varchar(20) NOT NULL CHECK (kind IN ('logo','photo','screenshot','other')),
      origin varchar(20) NOT NULL DEFAULT 'upload',
      storage_key varchar(255) NOT NULL,
      original_name varchar(255) NOT NULL,
      mime_type varchar(60) NOT NULL,
      bytes integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX prospect_assets_prospect_idx ON prospect_assets (prospect_id, kind);
    CREATE UNIQUE INDEX prospect_assets_key_uq ON prospect_assets (storage_key);

    CREATE TABLE business_analyses (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      prospect_id uuid NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      created_by uuid REFERENCES users(id) ON DELETE SET NULL,
      workflow varchar(30) NOT NULL,
      status varchar(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
      result jsonb,
      original_result jsonb,
      field_sources jsonb,
      audit jsonb,
      source_snapshot jsonb,
      warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
      confidence numeric(4,3),
      error_code varchar(60),
      error_message text,
      attempts integer NOT NULL DEFAULT 0,
      started_at timestamptz,
      finished_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX business_analyses_prospect_idx ON business_analyses (prospect_id, created_at DESC);
    CREATE INDEX business_analyses_status_idx ON business_analyses (status);

    CREATE TABLE lead_scores (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      prospect_id uuid NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      analysis_id uuid REFERENCES business_analyses(id) ON DELETE SET NULL,
      business_activity smallint NOT NULL CHECK (business_activity BETWEEN 0 AND 20),
      social_presence smallint NOT NULL CHECK (social_presence BETWEEN 0 AND 15),
      website_requirement smallint NOT NULL CHECK (website_requirement BETWEEN 0 AND 25),
      website_quality_gap smallint NOT NULL CHECK (website_quality_gap BETWEEN 0 AND 20),
      commercial_potential smallint NOT NULL CHECK (commercial_potential BETWEEN 0 AND 20),
      total smallint NOT NULL CHECK (total BETWEEN 0 AND 100),
      reasoning jsonb NOT NULL,
      recommended_approach text,
      origin varchar(10) NOT NULL CHECK (origin IN ('ai','manual')),
      adjusted_by uuid REFERENCES users(id) ON DELETE SET NULL,
      adjustment_note text,
      is_current boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK (total = business_activity + social_presence + website_requirement + website_quality_gap + commercial_potential)
    );
    CREATE UNIQUE INDEX lead_scores_current_uq ON lead_scores (prospect_id) WHERE is_current;

    CREATE TABLE ai_generation_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid,
      prospect_id uuid,
      analysis_id uuid,
      task varchar(30) NOT NULL,
      model varchar(80) NOT NULL,
      prompt_version varchar(30) NOT NULL,
      input_tokens integer NOT NULL DEFAULT 0,
      output_tokens integer NOT NULL DEFAULT 0,
      cost_usd numeric(10,5),
      latency_ms integer NOT NULL DEFAULT 0,
      status varchar(20) NOT NULL,
      error text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ai_logs_user_idx ON ai_generation_logs (user_id, created_at);
    CREATE INDEX ai_logs_task_idx ON ai_generation_logs (task, created_at);
  `)
}

export async function down(qi: QueryInterface) {
  await qi.sequelize.query(`
    DROP TABLE IF EXISTS ai_generation_logs, lead_scores, business_analyses, prospect_assets, prospects, users CASCADE;
  `)
}
