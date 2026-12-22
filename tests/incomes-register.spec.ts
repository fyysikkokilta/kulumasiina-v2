import { expect, test } from '@playwright/test'

import { wageReportsXml } from '@/lib/incomes-register'

const payer = {
  businessId: '1234567-8',
  contactName: 'Tess & Treasurer',
  contactPhone: '+358401234567'
}
const report = {
  reportId: 'aaaaaaaa-0000-0000-0000-000000000001',
  govId: '010101A123N',
  kilometers: 101,
  amountCents: 5528
}
const now = new Date('2026-12-21T10:00:00Z')

test('wageReportsXml reports a kilometre allowance per entry', { tag: '@node' }, () => {
  const xml = wageReportsXml(payer, '2026-12-20', [report], now)
  expect(xml).toContain(
    '<wrtir:WageReportsRequestToIR xmlns:wrtir="http://www.tulorekisteri.fi/2017/1/WageReportsToIR">'
  )
  expect(xml).toContain(
    '<PaymentPeriod><PaymentDate>2026-12-20</PaymentDate><StartDate>2026-12-20</StartDate><EndDate>2026-12-20</EndDate></PaymentPeriod>'
  )
  expect(xml).toContain(
    '<Payer><PayerIds><Id><Type>1</Type><Code>1234567-8</Code></Id></PayerIds></Payer>'
  )
  expect(xml).toContain(
    '<Report><ReportData><ActionCode>1</ActionCode><ReportId>aaaaaaaa-0000-0000-0000-000000000001</ReportId></ReportData>' +
      '<IncomeEarner><IncomeEarnerIds><Id><Type>2</Type><Code>010101A123N</Code></Id></IncomeEarnerIds></IncomeEarner>' +
      '<Transactions><Transaction><TransactionBasic><TransactionCode>311</TransactionCode><Amount>55.28</Amount></TransactionBasic>' +
      '<KmAllowance><Kilometers>101</Kilometers></KmAllowance></Transaction></Transactions></Report>'
  )
  // Text is escaped
  expect(xml).toContain('<Name>Tess &amp; Treasurer</Name>')
})
