import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  periodBounds,
  periodKm,
  sumFuel,
  sumExpenses,
  fipeSpan,
  fipeSeries,
  formatFipeVariation,
  periodLabel,
  pdfFilterSummary,
  buildTco,
  expensesByType,
  ticketMedioByType,
  rankingByLocal,
  topExpenses,
  fixedVariableTotals,
  costPerKmGroups,
  monthlyTcoSeries,
} from './reportMetrics.js'

const rec = (partial) => ({
  id: partial.id ?? 1,
  tipo_registro: 'Manutenção',
  data: '2026-08-10',
  quilometragem: 10000,
  valor: 100,
  descricao: '',
  local: '',
  ...partial,
})

describe('periodBounds', () => {
  it('returns first and last day of the selected month', () => {
    assert.deepEqual(periodBounds('mes', { month: '08', year: '2026' }), {
      start: '2026-08-01',
      end: '2026-08-31',
    })
  })

  it('returns null bounds for full history', () => {
    assert.deepEqual(periodBounds('historico', {}), { start: null, end: null })
  })
})

describe('periodKm', () => {
  it('uses max minus min odometer and ignores Desconsiderar KM', () => {
    const km = periodKm([
      rec({ quilometragem: 10000 }),
      rec({ quilometragem: 12000, descricao: 'Desconsiderar KM: sim' }),
      rec({ quilometragem: 11500, id: 2 }),
    ])
    assert.equal(km, 1500)
  })

  it('returns 0 when fewer than two valid odometer points exist', () => {
    assert.equal(periodKm([rec({ quilometragem: 10000 })]), 0)
  })
})

describe('sums', () => {
  it('sums all fuel fill-ups in the slice', () => {
    const records = [
      rec({ tipo_registro: 'abastecimento', valor: 200, id: 1 }),
      rec({ tipo_registro: 'abastecimento', valor: 180, id: 2, data: '2026-08-20' }),
    ]
    assert.equal(sumFuel(records), 380)
  })

  it('excludes fipe and KM inicial from expenses', () => {
    const records = [
      rec({ tipo_registro: 'Manutenção', valor: 400 }),
      rec({ tipo_registro: 'fipe', valor: 90000 }),
      rec({ tipo_registro: 'KM inicial', valor: 0 }),
      rec({ tipo_registro: 'abastecimento', valor: 200 }),
    ]
    assert.equal(sumExpenses(records), 400)
  })
})

describe('fipeSpan', () => {
  const history = [
    { data: '2026-06-02', valor: 80000 },
    { data: '2026-07-02', valor: 79000 },
    { data: '2026-08-04', valor: 77000 },
  ]

  it('uses last point on or before start vs last point on or before end', () => {
    const span = fipeSpan(history, '2026-08-01', '2026-08-31')
    assert.equal(span.insufficient, false)
    assert.equal(span.depreciation, 2000)
    assert.equal(span.startPoint.valor, 79000)
    assert.equal(span.endPoint.valor, 77000)
  })

  it('treats FIPE appreciation as negative cost', () => {
    const span = fipeSpan(
      [
        { data: '2026-07-02', valor: 70000 },
        { data: '2026-08-04', valor: 72000 },
      ],
      '2026-08-01',
      '2026-08-31',
    )
    assert.equal(span.depreciation, -2000)
  })

  it('is insufficient with a single FIPE point', () => {
    const span = fipeSpan([{ data: '2026-08-04', valor: 77000 }], '2026-08-01', '2026-08-31')
    assert.equal(span.insufficient, true)
    assert.equal(span.depreciation, 0)
  })
})

describe('buildTco', () => {
  const records = [
    rec({ tipo_registro: 'abastecimento', valor: 300, quilometragem: 10000, id: 1 }),
    rec({ tipo_registro: 'Manutenção', valor: 700, quilometragem: 11000, id: 2 }),
    rec({ tipo_registro: 'Impostos', valor: 500, quilometragem: 11000, id: 3 }),
  ]
  const fipeHistory = [
    { data: '2026-07-02', valor: 50000 },
    { data: '2026-08-04', valor: 48000 },
  ]

  it('adds depreciation to real cost when enabled', () => {
    const tco = buildTco({
      records,
      fipeHistory,
      includeDepreciation: true,
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31',
    })
    assert.equal(tco.disbursement, 1500)
    assert.equal(tco.depreciation, 2000)
    assert.equal(tco.realCost, 3500)
    assert.equal(tco.km, 1000)
    assert.equal(tco.costPerKm, 3.5)
  })

  it('uses only disbursement when depreciation is off', () => {
    const tco = buildTco({
      records,
      fipeHistory,
      includeDepreciation: false,
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31',
    })
    assert.equal(tco.realCost, 1500)
    assert.equal(tco.costPerKm, 1.5)
  })

  it('returns null cost per km when km is zero', () => {
    const tco = buildTco({
      records: [rec({ tipo_registro: 'Manutenção', valor: 100, quilometragem: 5000 })],
      fipeHistory: [],
      includeDepreciation: true,
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31',
    })
    assert.equal(tco.costPerKm, null)
    assert.equal(tco.km, 0)
  })
})

describe('expense breakdowns', () => {
  const records = [
    rec({ id: 1, tipo_registro: 'Manutenção', valor: 400, local: 'Oficina A', data: '2026-08-01' }),
    rec({ id: 2, tipo_registro: 'Manutenção', valor: 200, local: 'Oficina A', data: '2026-08-10' }),
    rec({ id: 3, tipo_registro: 'Multa', valor: 400, local: '', data: '2026-08-12' }),
    rec({ id: 4, tipo_registro: 'Pedágio', valor: 50, local: 'Sem parar', data: '2026-08-20' }),
    rec({ id: 5, tipo_registro: 'fipe', valor: 80000, data: '2026-08-04' }),
  ]

  it('groups expenses by type excluding fipe', () => {
    const byType = expensesByType(records)
    assert.equal(byType.Manutenção, 600)
    assert.equal(byType.Multa, 400)
    assert.equal(byType.fipe, undefined)
  })

  it('computes average ticket by type', () => {
    const tickets = ticketMedioByType(records)
    const manut = tickets.find((row) => row.tipo === 'Manutenção')
    assert.equal(manut.count, 2)
    assert.equal(manut.ticket, 300)
  })

  it('ranks locations and labels empty local', () => {
    const ranking = rankingByLocal(records)
    assert.equal(ranking[0].local, 'Oficina A')
    assert.equal(ranking[0].total, 600)
    const unnamed = ranking.find((row) => row.local === 'Não informado')
    assert.equal(unnamed.total, 400)
  })

  it('returns top expenses by value then newest date', () => {
    const top = topExpenses(records, 3)
    assert.equal(top[0].id, 3)
    assert.equal(top[1].id, 1)
    assert.equal(top[2].id, 2)
  })
})

describe('fixed vs variable and cost per km groups', () => {
  const records = [
    rec({ tipo_registro: 'abastecimento', valor: 200, quilometragem: 10000, id: 1 }),
    rec({ tipo_registro: 'Manutenção', valor: 300, quilometragem: 12000, id: 2 }),
    rec({ tipo_registro: 'Seguro', valor: 100, quilometragem: 12000, id: 3 }),
    rec({ tipo_registro: 'Pedágio', valor: 40, quilometragem: 12000, id: 4 }),
  ]

  it('classifies fuel as variable and insurance as fixed', () => {
    const split = fixedVariableTotals(records, 500, true)
    assert.equal(split.fixed, 600)
    assert.equal(split.variable, 540)
  })

  it('omits depreciation from fixed when toggle is off', () => {
    const split = fixedVariableTotals(records, 500, false)
    assert.equal(split.fixed, 100)
  })

  it('breaks cost per km into groups', () => {
    const groups = costPerKmGroups(records, 2000, 500, true)
    const fuel = groups.find((row) => row.label === 'Combustível')
    const dep = groups.find((row) => row.label === 'Depreciação')
    assert.equal(fuel.perKm, 0.1)
    assert.equal(dep.total, 500)
  })
})

describe('monthlyTcoSeries', () => {
  it('builds one point per month with optional depreciation', () => {
    const records = [
      rec({ tipo_registro: 'abastecimento', valor: 100, data: '2026-07-10', quilometragem: 10000 }),
      rec({ tipo_registro: 'Manutenção', valor: 200, data: '2026-08-10', quilometragem: 11000 }),
    ]
    const fipeHistory = [
      { data: '2026-06-02', valor: 60000 },
      { data: '2026-07-02', valor: 59000 },
      { data: '2026-08-04', valor: 58000 },
    ]
    const series = monthlyTcoSeries(records, fipeHistory, true)
    const august = series.find((row) => row.month === '2026-08')
    assert.equal(august.disbursement, 200)
    assert.equal(august.depreciation, 1000)
    assert.equal(august.realCost, 1200)
  })
})

describe('fipeSeries', () => {
  const history = [
    { data: '2026-06-02', valor: 80000 },
    { data: '2026-07-02', valor: 79000 },
    { data: '2026-08-04', valor: 77000 },
    { data: '2026-08-20', valor: 76800 },
  ]

  it('keeps one point per month (last reading of the month) and variation = last month minus first month', () => {
    const s = fipeSeries(history, '2026-07-01', '2026-08-31')
    assert.deepEqual(s.points.map((p) => p.month), ['2026-07', '2026-08'])
    assert.deepEqual(s.points.map((p) => p.valor), [79000, 76800])
    assert.equal(s.variation, -2200)
    assert.equal(s.insufficient, false)
    assert.ok(Math.abs(s.variationPct - (-2200 / 79000 * 100)) < 1e-9)
  })

  it('uses the whole history when bounds are null (historico), one point per month', () => {
    const s = fipeSeries(history, null, null)
    assert.deepEqual(s.points.map((p) => p.month), ['2026-06', '2026-07', '2026-08'])
    assert.equal(s.variation, 76800 - 80000)
  })

  it('groups several readings in one month into the last one, regardless of how many', () => {
    const daily = [
      { data: '2026-03-24', valor: 72272 },
      { data: '2026-03-25', valor: 72272 },
      { data: '2026-03-30', valor: 72100 },
      { data: '2026-04-02', valor: 72000 },
    ]
    const s = fipeSeries(daily, null, null)
    assert.deepEqual(s.points.map((p) => [p.month, p.data, p.valor]), [
      ['2026-03', '2026-03-30', 72100],
      ['2026-04', '2026-04-02', 72000],
    ])
    assert.equal(s.variation, 72000 - 72100)
  })

  it('a month cut by the period bounds uses its last in-period reading, not readings outside it', () => {
    const readings = [
      { data: '2026-05-03', valor: 71000 },
      { data: '2026-05-20', valor: 70800 },
      { data: '2026-05-31', valor: 70500 },
      { data: '2026-06-15', valor: 70000 },
    ]
    // Period starts on 10/05: May's in-period readings are 05-20 and 05-31; 05-03 is ignored.
    const s = fipeSeries(readings, '2026-05-10', '2026-06-30')
    assert.deepEqual(s.points.map((p) => [p.month, p.valor]), [['2026-05', 70500], ['2026-06', 70000]])
    assert.equal(s.variation, -500)
  })

  it('a period ending mid-month takes the last in-period reading of that month', () => {
    const readings = [
      { data: '2026-08-02', valor: 200 },
      { data: '2026-08-15', valor: 190 },
      { data: '2026-08-28', valor: 180 },
    ]
    const s = fipeSeries(readings, '2026-08-01', '2026-08-20')
    assert.deepEqual(s.points.map((p) => [p.month, p.data, p.valor]), [['2026-08', '2026-08-15', 190]])
    assert.equal(s.insufficient, true)
  })

  it('includes readings on the boundary days', () => {
    const s = fipeSeries(history, '2026-08-04', '2026-08-20')
    assert.deepEqual(s.points.map((p) => p.data), ['2026-08-20'])
  })

  it('is insufficient with a single month in the period and keeps that value, no delta', () => {
    const s = fipeSeries(history, '2026-06-01', '2026-06-30')
    assert.equal(s.insufficient, true)
    assert.equal(s.variation, 0)
    assert.equal(s.variationPct, 0)
    assert.equal(s.points.length, 1)
    assert.equal(s.points[0].valor, 80000)
  })

  it('is insufficient with several readings all in one month', () => {
    const s = fipeSeries([{ data: '2026-09-01', valor: 68600 }, { data: '2026-09-30', valor: 68557 }], '2026-09-01', '2026-09-30')
    assert.equal(s.insufficient, true)
    assert.equal(s.points.length, 1)
    assert.equal(s.points[0].valor, 68557)
  })

  it('is insufficient with no reading in the period', () => {
    const s = fipeSeries(history, '2025-01-01', '2025-01-31')
    assert.equal(s.insufficient, true)
    assert.equal(s.points.length, 0)
  })

  it('reports a rise as positive variation', () => {
    const s = fipeSeries([{ data: '2026-07-02', valor: 70000 }, { data: '2026-08-04', valor: 72000 }], '2026-07-01', '2026-08-31')
    assert.equal(s.variation, 2000)
  })

  it('does not divide by zero when the first month is zero', () => {
    const s = fipeSeries([{ data: '2026-07-02', valor: 0 }, { data: '2026-08-04', valor: 500 }], null, null)
    assert.equal(s.variationPct, 0)
  })
})

describe('formatFipeVariation', () => {
  it('formats a drop in pt-BR with whole reais and one-decimal percent', () => {
    assert.equal(formatFipeVariation(-3200, -3.8), '-R$ 3.200 (-3,8%)')
  })

  it('formats a rise with an explicit plus sign', () => {
    assert.equal(formatFipeVariation(1000, 2.5), '+R$ 1.000 (+2,5%)')
  })

  it('formats zero without a sign', () => {
    assert.equal(formatFipeVariation(0, 0), 'R$ 0 (0,0%)')
  })
})

describe('fipeSeries — Focão baseline, real DBA rows (vehicle_id=1)', () => {
  const raw = [
    { data: '2026-03-24', valor: 72272 }, { data: '2026-03-25', valor: 72272 }, { data: '2026-03-26', valor: 72272 },
    { data: '2026-03-27', valor: 72272 }, { data: '2026-03-28', valor: 72272 }, { data: '2026-03-29', valor: 72272 },
    { data: '2026-03-30', valor: 72272 }, { data: '2026-04-02', valor: 72272 },
    { data: '2026-05-04', valor: 70935 }, { data: '2026-06-02', valor: 73257 }, { data: '2026-07-02', valor: 72278 },
    { data: '2026-08-04', valor: 71044 }, { data: '2026-09-02', valor: 68557 }, { data: '2026-11-03', valor: 70253 },
  ]
  it('histórico: -R$ 2.019 (-2,8%), 03/2026…11/2026 one point per month, no 10/2026', () => {
    const s = fipeSeries(raw, null, null)
    assert.deepEqual(s.points.map((p) => p.month), ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-11'])
    assert.equal(s.points[0].valor, 72272)
    assert.equal(s.variation, -2019)
    assert.equal(formatFipeVariation(s.variation, s.variationPct), '-R$ 2.019 (-2,8%)')
  })
  it('interval 01/05–30/09: -R$ 2.378 (-3,4%), from 70.935 (05/2026) to 68.557 (09/2026)', () => {
    const s = fipeSeries(raw, '2026-05-01', '2026-09-30')
    assert.deepEqual(s.points.map((p) => p.month), ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09'])
    assert.equal(s.variation, -2378)
    assert.equal(formatFipeVariation(s.variation, s.variationPct), '-R$ 2.378 (-3,4%)')
  })
  it('September alone: single value 68.557, insufficient, no delta', () => {
    const s = fipeSeries(raw, '2026-09-01', '2026-09-30')
    assert.equal(s.insufficient, true)
    assert.equal(s.points[0].valor, 68557)
    assert.equal(s.variation, 0)
  })
})

describe('periodLabel', () => {
  it('period range shows dd/mm/yyyy – dd/mm/yyyy', () => {
    assert.equal(periodLabel({ periodMode: 'periodo', fromDate: '2026-05-01', toDate: '2026-09-30' }), 'Período: 01/05/2026 – 30/09/2026')
  })
  it('month mode shows mm/yyyy', () => {
    assert.equal(periodLabel({ periodMode: 'mes', month: '09', year: '2026' }), 'Período: 09/2026')
  })
  it('full history', () => {
    assert.equal(periodLabel({ periodMode: 'historico' }), 'Histórico completo')
  })
  it('period mode without both dates falls back to the same text as the page (no range)', () => {
    assert.equal(periodLabel({ periodMode: 'periodo', fromDate: '', toDate: '' }), 'Período: sem datas definidas')
  })
  it('PDF summary adds the depreciation flag', () => {
    assert.equal(pdfFilterSummary({ periodMode: 'historico', includeDepreciation: true }), 'Histórico completo · Incluir depreciação: sim')
    assert.equal(pdfFilterSummary({ periodMode: 'mes', month: '9', year: '2026', includeDepreciation: false }), 'Período: 09/2026 · Incluir depreciação: não')
  })
})
