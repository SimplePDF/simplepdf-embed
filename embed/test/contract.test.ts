import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import pinnedManifest from '../embed-api.json'

// The editor's own strict output schema, as a consumer validating results against the
// manifest would compile it (the SDK's generated zod validators cover inputs only).
const manifest: unknown = pinnedManifest

const buildPdfOutputSchema = (): Record<string, unknown> => {
  const operations = z.object({ operations: z.array(z.object({ request_type: z.string(), output_schema: z.record(z.string(), z.unknown()) }).loose()) }).loose().parse(manifest).operations
  const buildPdf = operations.find((operation) => operation.request_type === 'BUILD_PDF')
  if (buildPdf === undefined) {
    throw new Error('the manifest has no BUILD_PDF operation')
  }
  return buildPdf.output_schema
}

// The manifest editors served before the lint report: the same schema without `lint`.
const withoutLint = (outputSchema: Record<string, unknown>): Record<string, unknown> => {
  const { anyOf, ...schema } = z.object({ anyOf: z.array(z.object({ properties: z.record(z.string(), z.unknown()) }).loose()) }).loose().parse(outputSchema)
  const [running, succeeded, ...settled] = anyOf
  if (running === undefined || succeeded === undefined || !('lint' in succeeded.properties)) {
    throw new Error('expected the succeeded arm to declare lint')
  }
  const { lint: _lint, ...properties } = succeeded.properties
  return { ...schema, anyOf: [running, { ...succeeded, properties }, ...settled] }
}

const succeededJob = {
  job_id: 'job_1',
  status: 'succeeded',
  page_count: 2,
  warnings: [],
  preview: { success: false, error: { code: 'unexpected:internal_error', message: 'Preview unavailable' } },
}

// Two fields in adjacent rows on page 2 (plans/P155-pdf-layout-linter.md, the wire example).
const lint = {
  coverage: 'complete',
  findings: [
    {
      rule: 'widget_overlap',
      severity: 'error',
      page: 2,
      field_box: { x: 48, y: 212, width: 220, height: 28 },
      other_field_box: { x: 48, y: 237, width: 220, height: 28, region_marker: { line: 12, column: 3, instance: 1 } },
      hint: 'Overlapping fields. Increase vertical separation by at least 3 pt.',
    },
  ],
  omitted_finding_count: 1,
}

describe('the BUILD_PDF output contract', () => {
  it.each([
    { verdict: 'accepts', result: 'a result from an older editor, without lint', job: succeededJob, accepted: true },
    { verdict: 'accepts', result: 'a result with lint', job: { ...succeededJob, lint }, accepted: true },
    { verdict: 'accepts', result: 'an unavailable report', job: { ...succeededJob, lint: { coverage: 'unavailable', reason: 'time_limit' } }, accepted: true },
    { verdict: 'rejects', result: 'an unknown member beside lint', job: { ...succeededJob, lint, layout: {} }, accepted: false },
    { verdict: 'rejects', result: 'an unknown member inside lint', job: { ...succeededJob, lint: { ...lint, pages: [] } }, accepted: false },
  ])('the pinned manifest $verdict $result', ({ job, accepted }) => {
    expect(z.fromJSONSchema(buildPdfOutputSchema()).safeParse(job).success).toBe(accepted)
  })

  // Why the editor ships the report before any consumer pins the new manifest.
  it('rejects a result with lint under the strict schema editors served before it', () => {
    const older = z.fromJSONSchema(withoutLint(buildPdfOutputSchema()))
    expect(older.safeParse(succeededJob).success).toBe(true)
    expect(older.safeParse({ ...succeededJob, lint }).success).toBe(false)
  })
})
