import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import pinnedManifest from '../embed-api.json'

// The editor's own strict output schema, as a consumer validating results against the
// manifest would compile it (the SDK's generated zod validators cover inputs only).
const JobArms = z
  .object({ anyOf: z.array(z.object({ properties: z.object({ status: z.object({ const: z.string() }).loose() }).catchall(z.unknown()) }).loose()) })
  .loose()

const buildPdfOutputSchema = ((): Record<string, unknown> => {
  const buildPdf = pinnedManifest.operations.find((operation) => operation.request_type === 'BUILD_PDF')
  if (buildPdf === undefined) {
    throw new Error('the manifest has no BUILD_PDF operation')
  }
  return buildPdf.output_schema
})()

// The schema editors served before the report: the same, with no `lint` on the succeeded job.
const olderBuildPdfOutputSchema = ((): Record<string, unknown> => {
  const { anyOf, ...schema } = JobArms.parse(buildPdfOutputSchema)
  const succeeded = anyOf.find((arm) => arm.properties.status.const === 'succeeded')
  if (succeeded === undefined || !('lint' in succeeded.properties)) {
    throw new Error('expected the succeeded job to declare lint')
  }
  const { lint: _lint, ...properties } = succeeded.properties
  return { ...schema, anyOf: anyOf.map((arm) => (arm === succeeded ? { ...succeeded, properties } : arm)) }
})()

const currentValidator = z.fromJSONSchema(buildPdfOutputSchema)
const olderValidator = z.fromJSONSchema(olderBuildPdfOutputSchema)

const succeededJob = {
  job_id: 'job_1',
  status: 'succeeded',
  page_count: 2,
  warnings: [],
  preview: { success: false, error: { code: 'unexpected:internal_error', message: 'Preview unavailable' } },
}

const lint = {
  coverage: 'complete',
  findings: [
    {
      rule: 'widget_overlap',
      severity: 'error',
      page: 1,
      field_box: { x: 48, y: 212, width: 220, height: 28 },
      other_field_box: { x: 48, y: 237, width: 220, height: 28, region_marker: { line: 12, column: 3, instance: 1 } },
      hint: 'Overlapping fields. Increase vertical separation by at least 3 pt.',
    },
    { rule: 'blank_page', severity: 'warning', page: 2, hint: 'Page 2 has no marks or fields.' },
  ],
  omitted_finding_count: 1,
}

describe('the BUILD_PDF output contract', () => {
  it.each([
    { result: 'a result from an older editor, without lint', job: succeededJob },
    { result: 'a result with lint', job: { ...succeededJob, lint } },
    { result: 'an unavailable report', job: { ...succeededJob, lint: { coverage: 'unavailable', reason: 'time_limit' } } },
  ])('the pinned manifest accepts $result', ({ job }) => {
    expect(currentValidator.safeParse(job).success).toBe(true)
  })

  it('the pinned manifest rejects an unknown member on a complete report', () => {
    expect(currentValidator.safeParse({ ...succeededJob, lint: { ...lint, pages: [] } }).success).toBe(false)
  })

  // A strict consumer compiled from an older manifest rejects the report: it is additive only
  // for consumers that tolerate a member they do not know.
  it('rejects a result with lint under the strict schema editors served before it', () => {
    expect(olderValidator.safeParse(succeededJob).success).toBe(true)
    expect(olderValidator.safeParse({ ...succeededJob, lint }).success).toBe(false)
  })
})
