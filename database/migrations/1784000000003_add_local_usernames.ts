import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    await this.db.rawQuery(`
      ALTER TABLE users
        ADD COLUMN username varchar(63) UNIQUE
        CHECK (username ~ '^[a-z0-9][a-z0-9._-]{0,62}$');

      UPDATE users
      SET username = 'admin-' || id
      WHERE role = 'admin' AND password IS NOT NULL;
    `)
  }

  async down() {
    await this.db.rawQuery(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM users WHERE username IS NOT NULL AND password IS NOT NULL AND email IS NULL) THEN
          RAISE EXCEPTION 'Cannot remove usernames while password accounts rely on them';
        END IF;
      END $$;

      ALTER TABLE users DROP COLUMN username;
    `)
  }
}
