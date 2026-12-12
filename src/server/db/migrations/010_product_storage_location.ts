import type { Knex } from 'knex'

function firstRow(res: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(res) || res.length === 0) return undefined
  const head: unknown = res[0]
  return (Array.isArray(head) ? head[0] : head) as Record<string, unknown> | undefined
}

export async function up(knex: Knex): Promise<void> {
  const row = firstRow(await knex.raw(
    'SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    ['products', 'storage_location']
  ))
  if (Number(row?.c || 0) > 0) return
  await knex.raw('ALTER TABLE `products` ADD COLUMN `storage_location` VARCHAR(100) NULL AFTER `location`')
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE `products` DROP COLUMN `storage_location`').catch(() => {})
}
