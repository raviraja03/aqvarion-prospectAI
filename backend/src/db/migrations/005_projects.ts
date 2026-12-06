import type { QueryInterface } from 'sequelize'

// Phase 6: project names, duplication and a persistent activity log. A "project" is a prospect with its analysis,
// website generation, versions and published demo; there is no separate projects table to keep in step.
export async function up(qi: QueryInterface) {
  await qi.sequelize.query(`
    ALTER TABLE prospects ADD COLUMN project_name varchar(120);
    ALTER TABLE prospects ADD COLUMN duplicated_from_id uuid REFERENCES prospects(id) ON DELETE SET NULL;

    -- A duplicate intentionally shares its source's Instagram handle / website, so the "already in your workspace"
    -- guard applies to original projects only.
    DROP INDEX prospects_ig_handle_uq;
    DROP INDEX prospects_website_host_uq;
    CREATE UNIQUE INDEX prospects_ig_handle_uq ON prospects (lower(instagram_handle))
      WHERE instagram_handle IS NOT NULL AND deleted_at IS NULL AND duplicated_from_id IS NULL;
    CREATE UNIQUE INDEX prospects_website_host_uq ON prospects (lower(website_host))
      WHERE website_host IS NOT NULL AND deleted_at IS NULL AND duplicated_from_id IS NULL;
    CREATE INDEX prospects_created_idx ON prospects (created_at);
    CREATE INDEX prospects_category_idx ON prospects (lower(category));

    CREATE TABLE project_activity (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      prospect_id uuid NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      user_id uuid REFERENCES users(id) ON DELETE SET NULL,
      kind varchar(40) NOT NULL,
      message varchar(300) NOT NULL,
      meta jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX project_activity_prospect_idx ON project_activity (prospect_id, created_at DESC);
  `)
}

export async function down(qi: QueryInterface) {
  await qi.sequelize.query(`
    DROP TABLE IF EXISTS project_activity;
    DROP INDEX IF EXISTS prospects_category_idx;
    DROP INDEX IF EXISTS prospects_created_idx;
    DROP INDEX IF EXISTS prospects_ig_handle_uq;
    DROP INDEX IF EXISTS prospects_website_host_uq;
    -- Duplicates would violate the original indexes: remove them first.
    DELETE FROM prospects WHERE duplicated_from_id IS NOT NULL;
    CREATE UNIQUE INDEX prospects_ig_handle_uq ON prospects (lower(instagram_handle)) WHERE instagram_handle IS NOT NULL AND deleted_at IS NULL;
    CREATE UNIQUE INDEX prospects_website_host_uq ON prospects (lower(website_host)) WHERE website_host IS NOT NULL AND deleted_at IS NULL;
    ALTER TABLE prospects DROP COLUMN IF EXISTS duplicated_from_id;
    ALTER TABLE prospects DROP COLUMN IF EXISTS project_name;
  `)
}
