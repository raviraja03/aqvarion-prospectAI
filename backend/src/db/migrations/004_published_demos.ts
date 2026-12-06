import type { QueryInterface } from 'sequelize'

// Phase 5: published demos (one row per website, one slug for its whole life) and their optimised images.
export async function up(qi: QueryInterface) {
  await qi.sequelize.query(`
    CREATE TABLE published_demos (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      prospect_id uuid NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      generation_id uuid NOT NULL REFERENCES website_generations(id) ON DELETE CASCADE,
      version_id uuid REFERENCES website_versions(id) ON DELETE SET NULL,
      version_number integer,
      slug varchar(60) NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$'),
      business_name varchar(160) NOT NULL,
      status varchar(12) NOT NULL DEFAULT 'active' CHECK (status IN ('active','unpublished','expired','deleted')),
      -- Frozen production configuration. Public pages render this, never the live version row. NULL once deleted.
      config jsonb,
      config_hash char(64),
      deployment jsonb NOT NULL DEFAULT '{}'::jsonb,
      publish_count integer NOT NULL DEFAULT 1,
      published_by uuid REFERENCES users(id) ON DELETE SET NULL,
      published_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      unpublished_at timestamptz,
      deleted_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    -- A slug is never reused, not even after the demo is deleted (the row stays as a tombstone), so an old link can never land on another business.
    CREATE UNIQUE INDEX published_demos_slug_key ON published_demos (slug);
    CREATE UNIQUE INDEX published_demos_generation_live_key ON published_demos (generation_id) WHERE status <> 'deleted';
    CREATE INDEX published_demos_expiry_idx ON published_demos (status, expires_at);
    CREATE INDEX published_demos_prospect_idx ON published_demos (prospect_id);

    CREATE TABLE published_demo_images (
      demo_id uuid NOT NULL REFERENCES published_demos(id) ON DELETE CASCADE,
      asset_id uuid NOT NULL,
      mime varchar(30) NOT NULL,
      width integer NOT NULL,
      height integer NOT NULL,
      bytes integer NOT NULL,
      etag varchar(64) NOT NULL,
      data bytea NOT NULL,
      PRIMARY KEY (demo_id, asset_id)
    );
  `)
}

export async function down(qi: QueryInterface) {
  await qi.sequelize.query(`
    DROP TABLE IF EXISTS published_demo_images;
    DROP TABLE IF EXISTS published_demos;
  `)
}
