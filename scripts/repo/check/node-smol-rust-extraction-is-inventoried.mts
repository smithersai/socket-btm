/*
 * @file Asserts the Node Smol Rust-extraction manifest assigns every current
 *   socket-btm package directory exactly once before its implementation moves.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { errorMessage } from '@socketsecurity/lib-stable/errors/message'
import { getDefaultLogger } from '@socketsecurity/lib-stable/logger/default'

const logger = getDefaultLogger()
const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
)
const MANIFEST_PATH = '.config/repo/node-smol-rust-extraction.json'

export interface MigrationEntry {
  removalStatus: string
  sourcePath: string
}

export interface MigrationManifest {
  entries: MigrationEntry[]
  schemaVersion: number
}

export function isMigrationManifest(
  value: unknown,
): value is MigrationManifest {
  if (!value || typeof value !== 'object') {
    return false
  }
  if (!('schemaVersion' in value) || value.schemaVersion !== 1) {
    return false
  }
  if (!('entries' in value) || !Array.isArray(value.entries)) {
    return false
  }
  return value.entries.every(
    entry =>
      !!entry &&
      typeof entry === 'object' &&
      'sourcePath' in entry &&
      typeof entry.sourcePath === 'string' &&
      'removalStatus' in entry &&
      typeof entry.removalStatus === 'string',
  )
}

export function findInventoryDrift(repoRoot: string): string[] {
  const manifestPath = path.join(repoRoot, MANIFEST_PATH)
  if (!existsSync(manifestPath)) {
    return [`missing ${MANIFEST_PATH}`]
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error: unknown) {
    return [`invalid ${MANIFEST_PATH}: ${errorMessage(error)}`]
  }
  if (!isMigrationManifest(parsed)) {
    return [`invalid ${MANIFEST_PATH} structure`]
  }
  if (parsed.entries.length === 0) {
    return [`empty ${MANIFEST_PATH} inventory`]
  }
  const seen = new Set<string>()
  const drift: string[] = []
  for (const { sourcePath } of parsed.entries) {
    if (seen.has(sourcePath)) {
      drift.push(`duplicate entry: ${sourcePath}`)
    }
    seen.add(sourcePath)
  }
  const packagesPath = path.join(repoRoot, 'packages')
  if (!existsSync(packagesPath)) {
    // The drop landed (refactor(btm)!: 40b7e82a) — packages/ is gone, so the
    // manifest is the frozen relocation record: every entry must acknowledge
    // its source removal or the record misstates what this repo still owns.
    for (const { removalStatus, sourcePath } of parsed.entries) {
      if (removalStatus !== 'removed') {
        drift.push(
          `entry ${sourcePath} says removalStatus ${JSON.stringify(removalStatus)} but its source directory no longer exists — mark it removed`,
        )
      }
    }
    return [...new Set(drift)].toSorted()
  }
  const expected = new Set(
    readdirSync(packagesPath, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => `packages/${entry.name}`),
  )
  for (const sourcePath of expected) {
    if (!seen.has(sourcePath)) {
      drift.push(`missing entry: ${sourcePath}`)
    }
  }
  for (const sourcePath of seen) {
    if (!expected.has(sourcePath)) {
      drift.push(`unknown entry: ${sourcePath}`)
    }
  }
  return [...new Set(drift)].toSorted()
}

export function main(): void {
  const drift = findInventoryDrift(REPO_ROOT)
  if (drift.length === 0) {
    logger.success(
      'node-smol-rust-extraction-is-inventoried: every packages/* directory has one migration entry',
    )
    return
  }
  logger.error(
    `node-smol-rust-extraction-is-inventoried: ${drift.length} inventory mismatch(es)`,
  )
  for (const finding of drift) {
    logger.error(`  ${finding}`)
  }
  logger.error(
    `Where: ${MANIFEST_PATH} | Saw: a package directory without one matching sourcePath | Fix: add or remove the matching manifest entry`,
  )
  process.exitCode = 1
}

if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
  main()
}
