import { expect, test, _electron as electron, type ElectronApplication } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { closeElectronApp } from './support/electron-lifecycle'
import type { CompactGraphData } from '../../src/renderer/types/cli'

const appPath = resolve(__dirname, '../../out/main/index.js')
function findCli(): string {
  try {
    return execFileSync(process.platform === 'win32' ? 'where' : 'which', ['mdvdb'])
      .toString()
      .trim()
      .split('\n')[0]
  } catch {
    return ''
  }
}

for (const mode of ['cluster', 'topic'] as const) {
  test(`drags a 3D ${mode}, persists its pin, and restores it after undo and reload`, async () => {
    const cliPath = findCli()
    test.skip(!cliPath || !existsSync(appPath), 'Built app and mdvdb are required')
    test.setTimeout(90_000)
    const profile = mkdtempSync(join(tmpdir(), 'tesseract-cluster-profile-'))
    const vault = mkdtempSync(join(tmpdir(), 'tesseract-cluster-vault-'))
    let app: ElectronApplication | undefined
    try {
      mkdirSync(join(vault, '.markdownvdb'))
      writeFileSync(
        join(vault, '.markdownvdb/config.yaml'),
        'embedding:\n  provider: mock\n  dimensions: 8\n'
      )
      const names = ['Research', 'Engineering', 'Writing', 'Projects']
      const data: CompactGraphData = {
        format: 'mdvdb.graph.compact',
        version: 1,
        level: 'document',
        contexts: [],
        nodes: Array.from({ length: 48 }, (_, index) => ({
          id: `note-${index}`,
          path: `note-${index}.md`,
          label: null,
          cluster_id: Math.floor(index / 12) * 7 + 2,
          chunk_index: null
        })),
        edges: [],
        clusters: names.map((label, index) => ({
          id: index * 7 + 2,
          label,
          member_count: 12,
          keywords: [label]
        }))
      }
      data.custom_clusters = [
        ...data.clusters,
        { id: 200, label: 'Shared interests', member_count: 24, keywords: [] }
      ]
      for (const [index, node] of data.nodes.entries()) {
        const primary = Math.floor(index / 12) * 7 + 2
        node.custom_cluster_id = index === 47 ? null : primary
        node.custom_cluster_ids = index === 47 ? [] : [primary]
        if (index % 12 < 6) node.custom_cluster_ids.push(((Math.floor(index / 12) + 1) % 4) * 7 + 2)
        if (index < 24) node.custom_cluster_ids.push(200)
        node.custom_cluster_scores = node.custom_cluster_ids.map((_, i) => 0.8 - i * 0.15)
      }
      for (let index = 0; index < data.nodes.length; index++) {
        writeFileSync(
          join(vault, data.nodes[index].path),
          `# Note ${index}\n\nCluster arrangement test.\n`
        )
        for (const offset of [1, 2, 12])
          data.edges.push({
            source: `note-${index}`,
            target: `note-${(index + offset) % 48}`,
            weight: 1,
            context_text: null,
            field: null
          })
      }
      execFileSync(cliPath, ['ingest', '--root', vault], { timeout: 60_000 })
      writeFileSync(
        join(profile, 'config.json'),
        JSON.stringify({
          collections: [
            {
              id: 'clusters',
              name: 'Cluster Test',
              path: vault,
              addedAt: Date.now(),
              lastOpenedAt: Date.now()
            }
          ],
          activeCollectionId: 'clusters',
          onboardingComplete: true,
          cliPath,
          cliVersion: JSON.parse(execFileSync(cliPath, ['--version', '--json']).toString()).version
        })
      )
      app = await electron.launch({
        args: [
          ...(process.platform === 'linux'
            ? ['--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader']
            : []),
          `--user-data-dir=${profile}`,
          appPath
        ],
        env: { ...process.env, TESSERACT_E2E_AUTO_CREATE_EXAMPLE: '0' }
      })
      await app.evaluate(({ ipcMain }, snapshot) => {
        ipcMain.removeHandler('cli:graph')
        ipcMain.handle('cli:graph', () => snapshot)
      }, data)
      const page = await app.firstWindow()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.getByRole('tab', { name: 'Graph', exact: true }).click()
      if (mode === 'topic') {
        await page.getByTitle('Select graph view', { exact: true }).click()
        await page.getByRole('menuitemcheckbox', { name: /Topics/ }).click()
      }
      const labels = page.locator('.cluster-handle')
      await expect(labels).toHaveCount(4, { timeout: 20_000 })
      // Wait for automatic framing and initial force cooling before measuring a gesture.
      await expect
        .poll(async () => {
          const a = await labels.first().boundingBox()
          await page.waitForTimeout(200)
          const b = await labels.first().boundingBox()
          return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 100
        })
        .toBeLessThan(1)
      await page.screenshot({ path: test.info().outputPath('overview-before.png') })
      const handle = labels.filter({ hasText: 'Research' })
      if (mode === 'topic') {
        await expect(handle).toHaveAttribute('aria-label', 'Research, 18 documents')
        await expect(handle).toHaveAttribute('title', /move the 12 documents grouped here/)
        // Secondary-only topics remain available for highlighting without a duplicate spatial group.
        const shared = page.getByTitle('Highlight all members of Shared interests', { exact: true })
        await expect(shared).toBeVisible()
        await expect(shared.locator('.legend-count')).toHaveText('24')
        await shared.click()
        await expect(page.locator('.cluster-connection-count')).toHaveCount(0)
        await page.getByTitle('Clear Shared interests highlight', { exact: true }).click()
        await expect(page.locator('.legend-item-unassigned .legend-count')).toHaveText('1')
      }
      const box = await handle.boundingBox()
      if (!box) throw new Error('Cluster label missing')
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + 95, box.y + box.height / 2 + 65, { steps: 12 })
      await page.mouse.up()
      const release = page.getByRole('button', {
        name: 'Release position of Research',
        exact: true
      })
      await expect(release).toBeVisible()
      const saved = await page.evaluate(() =>
        Object.keys(localStorage)
          .filter((key) => key.startsWith('tesseract.cluster-arrangement.v1:'))
          .map((key) => JSON.parse(localStorage.getItem(key)!))
      )
      expect(saved.flatMap((value) => value.anchors)).toHaveLength(1)
      const anchor = saved.flatMap((value) => value.anchors)[0]
      expect(anchor.id).toBe(`${mode}:2`)
      expect([anchor.x, anchor.y, anchor.z].every(Number.isFinite)).toBe(true)
      await page.screenshot({ path: test.info().outputPath('overview-after.png') })

      await release.click()
      await expect(release).toHaveCount(0)
      await page.getByTitle(`Arrange ${mode}s`, { exact: true }).click()
      await page.getByRole('button', { name: 'Undo arrangement', exact: true }).click()
      await expect(release).toBeVisible()

      await page.reload()
      const graphTab = page.getByRole('tab', { name: 'Graph', exact: true })
      await graphTab.click()
      await expect(release).toBeVisible({ timeout: 20_000 })
      await expect(labels).toHaveCount(4)
      await expect(page.locator('.cluster-connection-count').first()).toBeVisible()
      await handle.click()
      await expect(page.locator('.cluster-connection-count')).toHaveCount(0)
      await handle.click()
      await expect(page.locator('.cluster-connection-count').first()).toBeVisible()

      // Identical numeric topic/cluster IDs must not share anchors or spacing.
      await page.getByTitle('Select graph view', { exact: true }).click()
      await page
        .getByRole('menuitemcheckbox', { name: mode === 'topic' ? /Clusters/ : /Topics/ })
        .click()
      await expect(release).toHaveCount(0)
      await page.getByTitle('Select graph view', { exact: true }).click()
      await page
        .getByRole('menuitemcheckbox', { name: mode === 'topic' ? /Topics/ : /Clusters/ })
        .click()
      await expect(release).toBeVisible()

      await page.getByTitle(`Arrange ${mode}s`, { exact: true }).click()
      const spacing = page.getByRole('slider', {
        name: mode === 'topic' ? 'Topic spacing' : 'Cluster spacing'
      })
      await spacing.focus()
      await spacing.press('End')
      await expect(spacing).toHaveValue('160')
      await expect(release).toBeVisible()
      await page.getByRole('button', { name: 'Reset arrangement', exact: true }).click()
      await expect(release).toHaveCount(0)
      await expect(spacing).toHaveValue('55')
      if (mode === 'topic') {
        await handle.focus()
        await handle.press('ArrowRight')
        await expect(release).toBeVisible()
        await page.getByRole('combobox', { name: 'Topics visualization' }).selectOption('tree')
        const tree = page.locator('.tree-canvas')
        await expect(tree).toBeVisible()
        await expect(page.locator('.cluster-handle')).toHaveCount(0)
        await expect(tree).toHaveAttribute('data-tree-max-depth', /^[3-9]/)
        await page.getByRole('slider', { name: 'Depth', exact: true }).focus()
        await page.getByRole('slider', { name: 'Depth', exact: true }).press('End')
        await expect(tree).toHaveAttribute('data-tree-node-count', '19')
        await expect(tree.locator('canvas')).toBeVisible()
        await page.screenshot({ path: test.info().outputPath('topic-link-tree.png') })
        await page.getByRole('button', { name: 'Collapse Research', exact: true }).click()
        await expect(tree).toHaveAttribute('data-tree-node-count', '1')
        await page.getByRole('button', { name: 'Expand Research', exact: true }).click()
        await expect(tree).toHaveAttribute('data-tree-node-count', '19')
        await page.getByRole('combobox', { name: 'Root topic' }).selectOption('200')
        await page.getByRole('slider', { name: 'Depth', exact: true }).focus()
        await page.getByRole('slider', { name: 'Depth', exact: true }).press('End')
        await expect(tree).toHaveAttribute('data-tree-node-count', '25')
        await page.getByRole('checkbox', { name: 'Other links', exact: true }).check()
        await page.getByRole('checkbox', { name: 'Linked notes outside topic' }).check()
        await page.getByRole('slider', { name: 'Depth', exact: true }).focus()
        await page.getByRole('slider', { name: 'Depth', exact: true }).press('End')
        await expect(tree).toHaveAttribute('data-tree-node-count', '49')
        await page
          .getByRole('searchbox', { name: 'Find a document in this topic tree' })
          .fill('note-0.md')
        await page
          .locator('.results')
          .getByRole('button', { name: 'note-0.md', exact: true })
          .click()
        await expect(page.locator('.graph-preview .file-name')).toHaveText('note-0.md')
        await page.keyboard.press('Escape')
        await expect(page.locator('.graph-preview')).toHaveCount(0)
        await page.getByTitle('Select graph view', { exact: true }).click()
        await page.getByRole('menuitemcheckbox', { name: /Clusters/ }).click()
        await expect(tree).toHaveCount(0)
        await page.getByTitle('Select graph view', { exact: true }).click()
        await page.getByRole('menuitemcheckbox', { name: /Topics/ }).click()
        await expect(tree).toBeVisible()
        await page.reload()
        await page.getByRole('tab', { name: 'Graph', exact: true }).click()
        await expect(page.locator('.tree-canvas')).toBeVisible()
        await page.getByRole('combobox', { name: 'Topics visualization' }).selectOption('groups')
        await expect(page.locator('.tree-canvas')).toHaveCount(0)
        await expect(labels).toHaveCount(4)
        await expect(release).toBeVisible()

        // Topic definitions can outlive all visible members in a scope.
        await app.evaluate(({ ipcMain }, snapshot) => {
          ipcMain.removeHandler('cli:graph')
          ipcMain.handle('cli:graph', () => ({
            ...snapshot,
            custom_clusters: [],
            nodes: snapshot.nodes.map((node) => ({
              ...node,
              custom_cluster_id: null,
              custom_cluster_ids: [],
              custom_cluster_scores: []
            }))
          }))
        }, data)
        await page.getByRole('combobox', { name: 'Topics visualization' }).selectOption('tree')
        await page.reload()
        await page.getByRole('tab', { name: 'Graph', exact: true }).click()
        await expect(
          page.getByText('No topic members in this scope.', { exact: true })
        ).toBeVisible()
        await expect(page.locator('.tree-canvas')).toHaveCount(0)
      }
      expect(errors).toEqual([])
    } finally {
      await closeElectronApp(app)
      rmSync(profile, { recursive: true, force: true })
      rmSync(vault, { recursive: true, force: true })
    }
  })
}
