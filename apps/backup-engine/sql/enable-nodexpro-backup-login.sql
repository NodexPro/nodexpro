-- Enable LOGIN only after verify-nodexpro-backup-role.sql is clean:
-- rolcanlogin = false, backup_is_member_of_postgres = false,
-- table / leftover DEFINER / sequence USAGE|UPDATE / column write lists empty,
-- public_can_create / db_can_create / vault_can_create = false.
-- Password only in SQL Editor. Never Git, chat, or the API env.

alter role nodexpro_backup login;

-- Then, in SQL Editor only:
-- alter role nodexpro_backup password 'PASTE_ONLY_IN_SQL_EDITOR';
