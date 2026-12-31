import type { OptimizePayload } from 'src/features/optimizer/types'
import type { PreOrderCreate } from 'src/features/preorders/types'
import type { Product } from 'src/features/products/types'
import {
  branch,
  client,
  edgeBandingProduct,
  minutesAgo,
  planResponse,
  preOrder,
  stockCheck,
  unplacedOptimizeResponse,
  workServices,
} from './fixtures/data'
import {
  BOARD,
  TAPE,
  boardMaterial,
  piece,
  seedOptimizer,
  stubOptimizer,
} from './fixtures/scenarios'
import { expect, test } from './fixtures/test'

test.beforeEach(async ({ api, loginAs }) => {
  await loginAs(['vendedor'], { user: { branchId: 1 } })
  stubOptimizer(api)
})

// Pre-order 157 went out with five pieces that did not fit, behind a yellow warning nobody read.
// Since then a piece left out BLOCKS: the wizard never reaches Cotización and says why.
test('una pieza que no entra cierra Cotización y dice por qué', async ({ page, api }) => {
  const material = boardMaterial()
  await seedOptimizer(page, [material])
  api.post(
    '/optimize/',
    unplacedOptimizeResponse([
      {
        materialKey: material.uid,
        label: 'Lateral',
        height: 3000,
        width: 600,
        quantity: 1,
        materialName: BOARD.name,
        usableHeight: 2420,
        usableWidth: 2130,
        reason: 'larger_than_sheet',
      },
    ]),
  )

  await page.goto('/preorders/new')
  await page.getByPlaceholder(/720×400×4/).fill('3000x600x1 Lateral')
  await page.keyboard.press('Enter')

  const footer = page.locator('.action-bar')
  await footer.getByRole('button', { name: /Optimización/ }).click()

  // The search ran with the piece as typed…
  await expect.poll(() => api.requests('POST', '/optimize/').length).toBe(1)
  const payload = api.requests('POST', '/optimize/')[0]?.postDataJSON() as OptimizePayload
  expect(payload.requirements).toEqual([
    expect.objectContaining({ height: 3000, width: 600, quantity: 1 }),
  ])

  // …and the answer is an error that names the piece and the useful area.
  const alert = page.locator('.alert-danger')
  await expect(alert).toContainText('Lateral')
  await expect(alert).toContainText('más grande que el área útil (2420×2130 mm)')

  // Cotización stays locked, in the trail and in the footer, with the same reason. The trail's
  // step answers a click with it too: a `title` is never shown on a phone.
  const reason = 'Una pieza no entra en el material'
  const quoteStep = page.getByRole('button', { name: 'Cotización', exact: true })
  await expect(quoteStep).toBeDisabled()
  await expect(quoteStep).toHaveAttribute('title', reason)
  // `force`: Playwright will not click an `aria-disabled` control, and a finger will.
  await quoteStep.click({ force: true })
  await expect(page.getByRole('status')).toContainText(`Cotización: ${reason}.`)

  await footer.getByRole('button', { name: /Costos/ }).click()
  await expect(footer.getByRole('button', { name: /Cotización/ })).toBeDisabled()
  await expect(footer).toContainText(reason)
})

// The Fullscreen API only paints the element it was given: a modal portalled to <body> would open
// behind it, invisible. Every modal of the optimizer mounts inside the workspace instead.
test('en pantalla completa, el modal del material se abre dentro del workspace', async ({
  page,
}) => {
  await page.goto('/preorders/new')
  await page.locator('.optimizer-workspace').evaluate((el) => el.requestFullscreen())
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)

  await page.getByRole('button', { name: 'Definir material' }).click()
  await expect(page.locator('.optimizer-workspace .modal.show')).toBeVisible()
})

// «Crear cotización» lives in the pinned bar, next to the total, like every step's next move. It
// says what it is waiting for until the form has it.
test('la cotización se crea desde la barra fija', async ({ page, api }) => {
  const banded = { ...piece(720, 560, 2, 'Lateral', { left: true }) }
  await seedOptimizer(
    page,
    [boardMaterial()],
    [{ ...banded, edgeBanding: { ...banded.edgeBanding, productId: TAPE.id } }],
  )
  api.post('/optimize/', planResponse())
  api.list('/clients/', [client()])
  api.post('/inventory/stock-check', stockCheck())
  api.post('/preorders/', preOrder())
  // The pre-order page the seller lands on.
  api.get('/preorders/123', preOrder())
  api.get('/preorders/123/review-link', {
    status: 'active',
    createdAt: minutesAgo(60),
    expiresAt: minutesAgo(-60 * 24 * 5),
    usedAt: null,
  })

  await page.goto('/preorders/new?step=costs')
  const footer = page.locator('.action-bar')
  await footer.getByRole('button', { name: /Cotización/ }).click()

  const create = footer.getByRole('button', { name: 'Crear cotización' })
  await expect(create).toBeDisabled()
  await expect(footer).toContainText('Falta elegir el cliente.')
  await expect(footer).toContainText('Total')

  await page.getByRole('button', { name: /Ana Pérez/ }).click()
  await expect(create).toBeEnabled()
  await create.click()

  await expect(page).toHaveURL(/\/preorders\/123$/)
  const sent = api.requests('POST', '/preorders/')[0]?.postDataJSON() as PreOrderCreate
  expect(sent).toMatchObject({ clientId: 1, priceLevel: 1, source: 'dashboard' })
})

// A hard tape cuts its piece 1 mm short per side, unless the seller unticks «✂ CD» in the piece's edges
// assistant: then the hint under the measure goes, the row says so, and the search gets the piece at
// the size typed.
test('«✂ CD» apaga el descuento de canto duro de una pieza', async ({ page, api }) => {
  const hard = edgeBandingProduct({
    id: '21',
    code: 'TC-BL-19-CD',
    name: 'TAPACANTO BLANCO 19X1MM',
    attributes: { bandType: 'Hard', width: 19, thickness: 1 },
  })
  api
    .list<Product>('/products/', (req) =>
      new URL(req.url()).searchParams.get('type') === 'edge_banding' ? [TAPE, hard] : [BOARD],
    )
    .get(`/products/${BOARD.id}/edge-bandings`, [TAPE, hard])
  api.post('/optimize/', planResponse())
  const twoLong = piece(720, 400, 1, 'Lateral', { left: true, right: true })
  const soft = piece(720, 560, 1, 'Fondo', { left: true })
  await seedOptimizer(
    page,
    [boardMaterial()],
    [
      { ...twoLong, edgeBanding: { ...twoLong.edgeBanding, productId: hard.id, bandType: 'Hard' } },
      { ...soft, edgeBanding: { ...soft.edgeBanding, productId: TAPE.id } },
    ],
  )

  await page.goto('/preorders/new')
  const rows = page.locator('.pieces-table tbody tr')
  const assistant = page.getByRole('dialog', { name: /Cantos por lado/ })
  const tick = assistant.getByRole('checkbox', { name: /✂ CD/ })
  // A soft tape cuts nothing: the tick has nothing to turn off.
  await page.getByRole('button', { name: 'Cantos por lado de la pieza 2' }).click()
  await expect(tick).toBeChecked()
  await expect(tick).toBeDisabled()
  await assistant.getByRole('button', { name: 'Listo' }).click()

  // 2L CD on 400: cut at 398, and the tick is on.
  await expect(rows.nth(0).locator('.piece-cut-hint')).toContainText('398')
  await page.getByRole('button', { name: 'Cantos por lado de la pieza 1' }).click()
  await expect(tick).toBeChecked()
  await tick.uncheck()
  await assistant.getByRole('button', { name: 'Listo' }).click()
  await expect(rows.nth(0).locator('.piece-cut-hint')).toHaveCount(0)
  await expect(rows.nth(0)).toContainText('sin ✂ CD')

  await page
    .locator('.action-bar')
    .getByRole('button', { name: /Optimización/ })
    .click()
  await expect.poll(() => api.requests('POST', '/optimize/').length).toBe(1)
  const payload = api.requests('POST', '/optimize/')[0]?.postDataJSON() as OptimizePayload
  expect(payload.requirements[0]).toMatchObject({ label: 'Lateral', hardEdgeCut: false })
  // On is the API's default: a piece left alone ships without the key.
  expect(payload.requirements[1]).not.toHaveProperty('hardEdgeCut')
})

// The despiece used to hide 600px of itself on a 1280 laptop, and every kind of work the shop added cost
// one more column. It fits now, on one line per plain row, with the ~34px Windows' two scroll bars take
// (headless Chrome draws none).
test('el despiece cabe en una portátil sin scroll horizontal', async ({ page }) => {
  await page.setViewportSize({ width: 1246, height: 800 })
  const banded = piece(2400, 1200, 2, 'Lateral izquierdo', { left: true, right: true, top: true })
  await seedOptimizer(
    page,
    [boardMaterial()],
    [
      { ...banded, edgeBanding: { ...banded.edgeBanding, productId: TAPE.id } },
      piece(720, 560, 1, 'Fondo'),
      { ...piece(720, 560, 1, 'Puerta'), divisionCode: 'DIV EN 5.5CM Y 3.5CM 1L CS' },
    ],
  )
  await page.goto('/preorders/new')
  const rows = page.locator('.pieces-table tbody tr')
  await expect(rows).toHaveCount(3)
  const hidden = await page
    .locator('.pieces-pane')
    .evaluate((pane) => pane.scrollWidth - pane.clientWidth)
  expect(hidden).toBe(0)
  for (const k of [0, 1]) expect((await rows.nth(k).boundingBox())?.height).toBeLessThan(44)
})

// `L` is the pair of sides along the piece's LONGER measure: a `1L` on 300×600 is banded along the
// 600 (`top`). Changing the measures so the other one is longer keeps the `1L` the seller chose.
test('el Canto 1L va en el lado más largo de la pieza', async ({ page, api }) => {
  api.post('/optimize/', planResponse())
  await seedOptimizer(
    page,
    [boardMaterial()],
    [piece(300, 600, 1, 'Repisa'), piece(300, 600, 1, 'Costado')],
  )

  await page.goto('/preorders/new')
  await page.getByLabel('Canto de la pieza 1', { exact: true }).selectOption('1L')
  await page.getByLabel('Canto de la pieza 2', { exact: true }).selectOption('1L')
  // The second one turns out to be 900 tall: its long side is now along the height.
  await page.getByLabel('Largo de la pieza 2').fill('900')
  await expect(page.getByLabel('Canto de la pieza 2', { exact: true })).toHaveValue('1L')

  await page
    .locator('.action-bar')
    .getByRole('button', { name: /Optimización/ })
    .click()
  await expect.poll(() => api.requests('POST', '/optimize/').length).toBe(1)
  const payload = api.requests('POST', '/optimize/')[0]?.postDataJSON() as OptimizePayload
  expect(payload.requirements.map((r) => [r.height, r.width, r.edgeBanding?.sides])).toEqual([
    [300, 600, ['top']],
    [900, 600, ['left']],
  ])
})

// On a phone the despiece is a list to read, and a piece is corrected in a sheet. The edits are the
// grid's own (`usePiecesEditor`), so they reach the search exactly as typed.
test('en el celular, una pieza se corrige en su hoja', { tag: '@movil' }, async ({ page, api }) => {
  await seedOptimizer(page, [boardMaterial()], [piece(720, 560, 2, 'Lateral')])
  api.post('/optimize/', planResponse())
  api.list('/additional-services/', workServices())

  await page.goto('/preorders/new')
  // A new piece from the quick-entry line, by its button rather than a key a phone hides.
  await page.getByPlaceholder(/720×400×4/).fill('400x300x1 Repisa')
  await page.getByRole('button', { name: 'Agregar', exact: true }).click()

  const rows = page.locator('.piece-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(1)).toContainText('Repisa')
  await expect(rows.nth(1)).toContainText('400 × 300 mm')

  await rows.first().click()
  const sheet = page.getByRole('dialog', { name: /Pieza #1/ })
  await expect(sheet).toBeVisible()
  await sheet.getByLabel('Cant.').fill('3')
  await sheet.getByLabel('Canto', { exact: true }).selectOption('2L')
  await sheet.getByRole('button', { name: 'Canto duro' }).click()
  // The grid's two assistants, from the sheet: a workshop code and a canto especial.
  await sheet.getByRole('button', { name: 'Trabajos' }).click()
  const work = page.getByRole('dialog', { name: /Trabajos de taller/ })
  await work.getByRole('button', { name: 'Agregar 2P (L)' }).click()
  await work.getByRole('button', { name: 'Listo' }).click()
  await expect(sheet).toContainText('2P (L)')
  await sheet.getByRole('button', { name: 'Cantos por lado' }).click()
  const edges = page.getByRole('dialog', { name: /Cantos por lado/ })
  await expect(edges.getByLabel('Canto del lado largo de abajo')).toContainText('Canto de la pieza')
  await edges.getByRole('button', { name: 'Listo' }).click()
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Listo' }).click()
  await expect(sheet).toBeHidden()

  await expect(rows.first()).toContainText('×3')
  await expect(rows.first()).toContainText('2L CD')

  // Duplicar and Eliminar act on the piece the sheet is open on.
  await rows.nth(1).click()
  await page
    .getByRole('dialog', { name: /Pieza #2/ })
    .getByRole('button', { name: 'Eliminar' })
    .click()
  await expect(rows).toHaveCount(1)

  await page
    .locator('.action-bar')
    .getByRole('button', { name: /Optimización/ })
    .click()
  await expect.poll(() => api.requests('POST', '/optimize/').length).toBe(1)
  const payload = api.requests('POST', '/optimize/')[0]?.postDataJSON() as OptimizePayload
  expect(payload.requirements).toEqual([
    expect.objectContaining({
      height: 720,
      width: 560,
      quantity: 3,
      work: [{ text: '2P (L)', serviceId: 1, units: 2 }],
      edgeBanding: expect.objectContaining({
        productId: Number(TAPE.id),
        sides: expect.arrayContaining(['left', 'right']),
      }),
    }),
  ])
})

// A question asked from inside a dialog opens over it and owns the keyboard: Tab stays in the
// question, and Esc closes the question alone. CoreUI listens for Esc in every open dialog at once,
// and its focus trap pulled the focus back into the dialog underneath.
test('borrar un borrador pregunta encima de Borradores, que sigue abierto', async ({
  page,
  api,
}) => {
  api.list('/optimization-drafts/', [
    {
      id: 7,
      name: 'Cocina Pérez',
      clientId: null,
      branch: branch(),
      createdAt: minutesAgo(90),
      updatedAt: minutesAgo(30),
    },
  ])
  api.delete('/optimization-drafts/7', null)

  await page.goto('/preorders/new')
  await page.getByRole('button', { name: 'Acciones' }).click()
  await page.getByRole('button', { name: 'Borradores…' }).click()
  const drafts = page.getByRole('dialog', { name: 'Borradores guardados' })
  const remove = drafts.getByRole('button', { name: 'Eliminar borrador' })
  const question = page.getByRole('alertdialog', { name: 'Eliminar borrador' })

  await remove.click()
  await expect(question).toContainText('Cocina Pérez')
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab')
    await expect(question.locator(':focus')).toHaveCount(1)
  }
  await page.keyboard.press('Escape')
  await expect(question).toBeHidden()
  await expect(drafts).toBeVisible()
  expect(api.requests('DELETE', '/optimization-drafts/7')).toHaveLength(0)

  await remove.click()
  await question.getByRole('button', { name: 'Eliminar' }).click()
  await expect.poll(() => api.requests('DELETE', '/optimization-drafts/7').length).toBe(1)
  await expect(question).toBeHidden()
  await expect(drafts).toBeVisible()
})

// A tape that is not the board's coordinated one used to be picked row by row from the whole
// catalogue. Now it is copied once (Ctrl+C on its cell) and pasted (Ctrl+V) onto the checked rows,
// however far apart, and the next rows offer it «en uso» in their own list.
test('un tapacanto elegido a mano se copia a filas salteadas', async ({ page, api }) => {
  const black = edgeBandingProduct({
    id: '22',
    code: 'TC-NG-19',
    name: 'TAPACANTO NEGRO 19X0.45MM',
    alias: 'NGR',
  })
  api.list<Product>('/products/', (req) =>
    new URL(req.url()).searchParams.get('type') === 'edge_banding' ? [TAPE, black] : [BOARD],
  )
  api.post('/optimize/', planResponse())
  const withTape = (p: ReturnType<typeof piece>, productId: string) => ({
    ...p,
    edgeBanding: { ...p.edgeBanding, productId },
  })
  await seedOptimizer(
    page,
    [boardMaterial()],
    [
      withTape(piece(720, 560, 1, 'Puerta', { left: true }), black.id),
      withTape(piece(720, 400, 1, 'Lateral', { left: true }), TAPE.id),
      withTape(piece(600, 400, 1, 'Repisa', { left: true }), TAPE.id),
      withTape(piece(720, 396, 1, 'Puerta 2', { left: true }), TAPE.id),
    ],
  )

  await page.goto('/preorders/new')
  const rows = page.locator('.pieces-table tbody tr')
  const tapacanto = (row: number) =>
    rows.nth(row).locator('[data-copy-field="edgeBandingProductId"] button').first()

  await tapacanto(0).focus()
  await page.keyboard.press('Control+c')
  await expect(page.getByText('Copiado: Tapacanto')).toBeVisible()

  await page.getByLabel('Seleccionar pieza 2').check()
  await page.getByLabel('Seleccionar pieza 4').check()
  await expect(page.getByRole('button', { name: 'Pegar tapacanto (2)' })).toBeVisible()
  await page.keyboard.press('Control+v')

  // The cell shows a tape by the alias the shop knows it by; its whole name is the accessible one.
  await expect(tapacanto(1)).toHaveText('NGR')
  await expect(tapacanto(1)).toHaveAccessibleName(/NEGRO 19X0.45MM \(TC-NG-19\)/)
  await expect(tapacanto(2)).toHaveText('BLN')
  await expect(tapacanto(3)).toHaveText('NGR')

  // And under the mouse, well before a native `title`; gone with the mouse, however soon it leaves.
  const tip = page.getByRole('tooltip')
  await tapacanto(1).hover()
  await expect(tip).toHaveText('TAPACANTO NEGRO 19X0.45MM (TC-NG-19)', { timeout: 500 })
  await tapacanto(2).hover()
  await expect(tip).toContainText('BLANCO')
  await page.mouse.move(0, 0)
  await expect(tip).toHaveCount(0)

  // The third row keeps the coordinated tape, but its list now offers the black one too.
  await tapacanto(2).click()
  await expect(page.locator('.dropdown-menu.show').getByText('TC-NG-19 · en uso')).toBeVisible()
  await page.keyboard.press('Escape')

  await page
    .locator('.action-bar')
    .getByRole('button', { name: /Optimización/ })
    .click()
  await expect.poll(() => api.requests('POST', '/optimize/').length).toBe(1)
  const payload = api.requests('POST', '/optimize/')[0]?.postDataJSON() as OptimizePayload
  expect(payload.requirements.map((r) => r.edgeBanding?.productId)).toEqual([22, 22, 20, 22])
})

// The works of a piece are one box: the code says which service it is, and one that no service reads
// goes to the shop all the same, in amber, until someone says what bills it. The count lands on the
// bill by itself, where only its price is the seller's.
test('un código de taller se cobra solo, y el que no se reconoce lo dice', async ({
  page,
  api,
}) => {
  api.list('/additional-services/', workServices())
  api.post('/optimize/', planResponse())
  api.list('/clients/', [client()])
  api.post('/inventory/stock-check', stockCheck())
  api.post('/preorders/', preOrder())
  api.get('/preorders/123', preOrder())
  api.get('/preorders/123/review-link', { status: 'none' })
  await seedOptimizer(
    page,
    [boardMaterial()],
    [
      // Four doors of a quote from before the works were a list.
      { ...piece(720, 560, 4, 'Puerta'), hingingCode: '2P (L)' },
      piece(600, 400, 1, 'Mesa'),
      piece(600, 400, 1, 'Mesa abajo'),
      piece(500, 400, 3, 'Fondo'),
    ],
  )
  await page.goto('/preorders/new')
  const rows = page.locator('.pieces-table tbody tr')
  const box = (n: number) => page.getByLabel(`Trabajo de taller de la pieza ${n}`)
  const amber = (n: number) => rows.nth(n - 1).locator('.filter-chip--warning')

  // The same work twice is refused, not billed twice.
  await box(1).fill('2p (l)')
  await box(1).press('Enter')
  await expect(page.getByText('La pieza 1 ya lleva «2P (L)»')).toBeVisible()
  // Not `fill('')`: Playwright empties a box with Supr, which here deletes the row.
  await box(1).press('ControlOrMeta+a')
  await box(1).press('Backspace')
  await expect(box(1)).toHaveValue('')

  // Nothing reads «558»: it stays as typed, and the assistant is where its service is told.
  await box(4).fill('558')
  await box(4).press('Enter')
  await expect(amber(4)).toHaveText('558')
  await page.getByRole('button', { name: 'Trabajos de taller de la pieza 4' }).click()
  const ask = page.getByRole('dialog', { name: /Trabajos de taller/ })
  await ask.getByLabel('Servicio que cobra 558').selectOption({ label: 'Ranurado' })
  await ask.getByRole('button', { name: 'Listo' }).click()
  await expect(amber(4)).toHaveCount(0)

  // A column pasted from Excel: an ensamble marks its layers.
  await box(2).focus()
  await box(2).evaluate((el) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text', 'E1\nE1')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }))
  })
  await expect(rows.nth(2)).toContainText('E1')

  const footer = page.locator('.action-bar')
  await footer.getByRole('button', { name: /Optimización/ }).click()
  await expect.poll(() => api.requests('POST', '/optimize/').length).toBe(1)
  await footer.getByRole('button', { name: /Costos/ }).click()

  // 4 doors × 2, 3 grooves and one assembly: nobody typed a quantity, and none can be.
  const line = (name: string) => page.locator('.service-line').filter({ hasText: name })
  await expect(page.locator('.service-line')).toHaveCount(3)
  for (const [name, quantity] of [
    ['Abisagrado', '8'],
    ['Ranurado', '3'],
    ['Ensamble 2 piezas', '1'],
  ] as const) {
    await expect(line(name)).toContainText('Del despiece')
    await expect(line(name).locator('.service-line__qty')).toContainText(quantity)
    await expect(line(name).locator('input')).toHaveCount(1)
  }
  // Key by key: the line used to jump to the top of the list on the first one, away from the caret.
  await line('Ensamble 2 piezas').getByRole('spinbutton').fill('')
  await page.keyboard.type('3.75')
  await expect(page.locator('.service-line').last()).toContainText('Ensamble 2 piezas')

  await footer.getByRole('button', { name: /Cotización/ }).click()
  await page.getByRole('button', { name: /Ana Pérez/ }).click()
  await footer.getByRole('button', { name: 'Crear cotización' }).click()
  await expect(page).toHaveURL(/\/preorders\/123$/)
  const quote = api.requests('POST', '/preorders/')[0]?.postDataJSON() as PreOrderCreate
  expect(quote.requirements.map((r) => r.work)).toEqual([
    [{ text: '2P (L)', serviceId: 1, units: 2 }],
    undefined,
    undefined,
    [{ text: '558', serviceId: 6 }],
  ])
  expect(quote.requirements[0]).not.toHaveProperty('hingingCode')
  for (const layer of [1, 2]) {
    expect(quote.requirements[layer]).toMatchObject({ assemblyCode: 'E1', assemblyAllowance: true })
  }
  expect(quote.additionalServices).toEqual([
    { serviceId: 1, name: 'Abisagrado', unitPrice: 0.25, quantity: 8, fromPieces: true },
    { serviceId: 6, name: 'Ranurado', unitPrice: 2, quantity: 3, fromPieces: true },
    { serviceId: 3, name: 'Ensamble 2 piezas', unitPrice: 3.75, quantity: 1, fromPieces: true },
  ])
})

// The shop reads one spelling, whatever was typed, and what a code leaves unsaid is asked: on Enter the
// answers are under the box, and a code left half said stays red and stops the quote.
test('un código mal escrito se corrige, y lo que le falta se pregunta', async ({ page, api }) => {
  api.list('/additional-services/', workServices())
  api.post('/optimize/', planResponse())
  api.post('/inventory/stock-check', stockCheck())
  await seedOptimizer(
    page,
    [boardMaterial()],
    [1, 2, 3, 4].map((n) => piece(720, 560, 1, `Puerta ${n}`)),
  )
  await page.goto('/preorders/new')
  const rows = page.locator('.pieces-table tbody tr')
  const box = (n: number) => page.getByLabel(`Trabajo de taller de la pieza ${n}`)
  const tags = (n: number) => rows.nth(n - 1).locator('.filter-chip')
  const list = page.getByRole('listbox')

  // Two spellings of one work, two works in one text, and leaving the box files it too.
  await box(1).fill('p2 l')
  await box(1).press('Enter')
  await box(1).fill('2p(l) 3pc')
  await box(1).press('Enter')
  await expect(page.getByText('La pieza 1 ya lleva «2P (L)»')).toBeVisible()
  await box(1).press('ControlOrMeta+a')
  await page.keyboard.type('3pc ran3mm')
  await box(2).focus()
  await expect(tags(1)).toHaveText(['2P (L)', '3P (C)', 'RAN 3MM'])

  // No side: Enter lights the first answer instead of guessing, and the arrows reach the other.
  await page.keyboard.type('2p')
  await expect(list.getByRole('option')).toHaveText([
    /2P \(L\).*largo · 720 mm/,
    /2P \(C\).*560 mm/,
  ])
  await page.keyboard.press('Enter')
  await expect(tags(2)).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(tags(2)).toHaveText(['2P (C)'])
  await expect(box(2)).toBeFocused()

  // A slip offers what it was meant to be; a count the shop never used asks for a yes.
  await page.keyboard.type('2o (l)')
  await list.getByRole('option', { name: '2P (L)' }).click()
  await expect(tags(2)).toHaveText(['2P (C)', '2P (L)'])
  await box(3).fill('22p (l)')
  await list.getByRole('option', { name: 'Sí, 22 en cada una' }).click()
  await expect(tags(3)).toHaveText(['22P (L)'])
  await expect(tags(3)).not.toHaveClass(/warning|danger/)
  // Backspace on the empty box takes the last tag off.
  await box(3).press('Backspace')
  await expect(tags(3)).toHaveCount(0)

  // Left half said, it is not lost: red, and in the way of the quote until its tag is touched.
  await box(4).fill('3p')
  await box(3).focus()
  await expect(tags(4)).toHaveText(['3P'])
  await expect(tags(4)).toHaveClass(/danger/)
  await expect(page.getByText(/perforaciones sin decir en qué lado/)).toBeVisible()
  await page.getByRole('button', { name: 'Corregir 3P de la pieza 4' }).click()
  await list.getByRole('option', { name: '3P (L)' }).click()
  await expect(tags(4)).toHaveText(['3P (L)'])
  await expect(page.getByText(/perforaciones sin decir en qué lado/)).toHaveCount(0)

  await page
    .locator('.action-bar')
    .getByRole('button', { name: /Optimización/ })
    .click()
  await expect.poll(() => api.requests('POST', '/optimize/').length).toBe(1)
  const payload = api.requests('POST', '/optimize/')[0]?.postDataJSON() as OptimizePayload
  expect(payload.requirements.map((r) => r.work?.map((w) => [w.text, w.units]))).toEqual([
    [
      ['2P (L)', 2],
      ['3P (C)', 3],
      ['RAN 3MM', undefined],
    ],
    [
      ['2P (C)', 2],
      ['2P (L)', 2],
    ],
    undefined,
    [['3P (L)', 3]],
  ])
})

// The count changed in the assistant is the code's: the row, the bill and the diagram say the same one.
test('la cantidad del asistente cambia el código, el cobro y el diagrama', async ({
  page,
  api,
}) => {
  const plan = planResponse()
  const labelled = (workText: string) => ({
    ...plan,
    layoutGroups: plan.layoutGroups.map((g) => ({
      ...g,
      layout: {
        ...g.layout,
        placedPieces: g.layout.placedPieces.map((p, i) => (i ? p : { ...p, workText })),
      },
    })),
  })
  api.list('/additional-services/', workServices())
  api.post('/optimize/', labelled('2P (L)'))
  await seedOptimizer(page, [boardMaterial()], [piece(720, 560, 4, 'Puerta')])
  await page.goto('/preorders/new')
  await page.getByLabel('Trabajo de taller de la pieza 1').fill('2p l')
  await page.keyboard.press('Enter')
  const footer = page.locator('.action-bar')
  await footer.getByRole('button', { name: /Optimización/ }).click()
  const canvas = page.locator('.plan-canvas').getByRole('img', { name: /Tablero/ })
  await expect(canvas).toContainText('2P (L)')

  api.post('/optimize/', labelled('3P (L)'))
  await footer.getByRole('button', { name: /Despiece/ }).click()
  await page.getByRole('button', { name: 'Trabajos de taller de la pieza 1' }).click()
  const assistant = page.getByRole('dialog', { name: /Trabajos de taller/ })
  // Emptied and typed again: the box used to refuse to be empty, and the 3 made it 23.
  await assistant.getByRole('spinbutton').press('End')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('3')
  await expect(assistant.getByRole('spinbutton')).toHaveValue('3')
  await expect(assistant.locator('.work-assistant__row')).toContainText('3P (L)')
  await assistant.getByRole('button', { name: 'Listo' }).click()
  await expect(page.locator('.pieces-table tbody tr .filter-chip')).toHaveText(['3P (L)'])

  await footer.getByRole('button', { name: /Optimización/ }).click()
  await expect(canvas).toContainText('3P (L)')
  expect(api.requests('POST', '/optimize/')).toHaveLength(2)
  await footer.getByRole('button', { name: /Costos/ }).click()
  await expect(page.locator('.service-line__qty')).toContainText('12')
  // The same plan, asked for once: nothing else moved.
  expect(api.requests('POST', '/optimize/')).toHaveLength(2)
})

// Until the admin says which services are the shop's work, the column is what it was: codes that go to
// the shop, with no warning and nothing on the bill.
test('sin servicios de taller, los códigos se escriben y se copian igual', async ({
  page,
  api,
}) => {
  api.post('/optimize/', planResponse())
  await seedOptimizer(
    page,
    [boardMaterial()],
    [
      { ...piece(720, 560, 4, 'Puerta'), hingingCode: '2P (L)' },
      { ...piece(500, 400, 1, 'Fondo'), divisionCode: 'DIV 2/50' },
    ],
  )
  await page.goto('/preorders/new')
  const rows = page.locator('.pieces-table tbody tr')
  const box = (n: number) => page.getByLabel(`Trabajo de taller de la pieza ${n}`)
  await box(1).fill('RAN 3MM')
  await box(1).press('Enter')
  await expect(rows.nth(0).locator('.filter-chip')).toHaveText(['2P (L)', 'RAN 3MM'])
  await expect(page.locator('.pieces-table .filter-chip--warning')).toHaveCount(0)
  // The assistant still offers the usual codes, with no service to choose.
  await page.getByRole('button', { name: 'Trabajos de taller de la pieza 1' }).click()
  const assistant = page.getByRole('dialog', { name: /Trabajos de taller/ })
  await assistant.getByRole('button', { name: '3 por pieza' }).click()
  await expect(assistant.getByRole('button', { name: 'Agregar 3P (L)' })).toBeVisible()
  await expect(assistant.getByRole('button', { name: 'Usuales DIV', exact: true })).toBeVisible()
  await expect(assistant.locator('select')).toHaveCount(0)
  await assistant.getByRole('button', { name: 'Listo' }).click()

  // The whole cell travels with Ctrl+C / Ctrl+V, over whatever the other one had.
  await box(1).focus()
  await page.keyboard.press('Control+c')
  await box(2).focus()
  await page.keyboard.press('Control+v')
  await expect(rows.nth(1).locator('.filter-chip')).toHaveText(['2P (L)', 'RAN 3MM'])

  const footer = page.locator('.action-bar')
  await footer.getByRole('button', { name: /Optimización/ }).click()
  await expect.poll(() => api.requests('POST', '/optimize/').length).toBe(1)
  const payload = api.requests('POST', '/optimize/')[0]?.postDataJSON() as OptimizePayload
  for (const r of payload.requirements) {
    expect(r).toMatchObject({ hingingCode: '2P (L)', work: [{ text: 'RAN 3MM' }] })
    expect(r).not.toHaveProperty('divisionCode')
  }
  await footer.getByRole('button', { name: /Costos/ }).click()
  await expect(page.getByText('Sin servicios adicionales.')).toBeVisible()
  await expect(page.getByText(/ningún servicio los cobra/)).toHaveCount(0)
})

// Each side of the piece carries one thing, so a canto especial is picked by touching its side; the
// notation still works, from the cell itself.
test('un canto especial se elige por lado o se escribe', async ({ page, api }) => {
  const black = edgeBandingProduct({
    id: '22',
    code: 'TC-NG-19',
    name: 'TAPACANTO NEGRO 19X0.45MM',
    alias: 'NGR',
  })
  api.list<Product>('/products/', (req) =>
    new URL(req.url()).searchParams.get('type') === 'edge_banding' ? [TAPE, black] : [BOARD],
  )
  api.post('/optimize/', planResponse())
  const banded = (label: string) => {
    const p = piece(720, 560, 1, label, { left: true })
    return { ...p, edgeBanding: { ...p.edgeBanding, productId: TAPE.id } }
  }
  await seedOptimizer(page, [boardMaterial()], [banded('Puerta'), banded('Lateral')])
  await page.goto('/preorders/new')
  const rows = page.locator('.pieces-table tbody tr')
  const assistant = page.getByRole('dialog', { name: /Cantos por lado/ })
  const open = (n: number) =>
    page.getByRole('button', { name: `Cantos por lado de la pieza ${n}`, exact: true })

  // Touching the drawing's lower long side opens its list.
  await open(1).click()
  await assistant.locator('.edges-assistant__side').nth(1).click()
  await page.locator('.dropdown-menu.show').getByText('NEGRO 19X0.45MM').click()
  await expect(assistant.getByLabel('Canto del lado largo de abajo')).toContainText('NEGRO')
  await assistant.getByRole('button', { name: 'Listo' }).click()
  await expect(rows.nth(0)).toContainText('+1L CS NGR')
  // The caret is back on the cell it was opened from.
  await expect(open(1)).toBeFocused()

  // Typing on the cell opens the box with the first letter already in it.
  await open(2).focus()
  await page.keyboard.type('1C CS NGR')
  await page.keyboard.press('Enter')
  await assistant.getByRole('button', { name: 'Listo' }).click()
  await expect(rows.nth(1)).toContainText('+1C CS NGR')

  await page
    .locator('.action-bar')
    .getByRole('button', { name: /Optimización/ })
    .click()
  await expect.poll(() => api.requests('POST', '/optimize/').length).toBe(1)
  const payload = api.requests('POST', '/optimize/')[0]?.postDataJSON() as OptimizePayload
  expect(payload.requirements.map((r) => r.specialEdges)).toEqual([
    [{ side: 'right', productId: 22 }],
    [{ side: 'top', productId: 22 }],
  ])
  expect(payload.requirements.map((r) => r.edgeBanding?.sides)).toEqual([['left'], ['left']])
})

// The arrow of a column that holds several values asks which one to repeat, and the row's actions are
// one menu.
test('«Igualar» y el menú de la fila', async ({ page }) => {
  const first = { ...piece(720, 560, 1, 'Puerta', { left: true, right: true }) }
  await seedOptimizer(
    page,
    [boardMaterial()],
    [
      {
        ...first,
        edgeBanding: { ...first.edgeBanding, productId: TAPE.id },
        hingingCode: '2P (L)',
        assemblyCode: 'E7',
        assemblyAllowance: true,
      },
      piece(600, 400, 1, 'Repisa'),
    ],
  )
  await page.goto('/preorders/new')
  const rows = page.locator('.pieces-table tbody tr')
  await page.getByRole('button', { name: 'Igualar cantos en todas' }).click()
  await page.getByRole('button', { name: 'Canto, tipo y tapacanto' }).click()
  await expect(page.getByLabel('Canto de la pieza 2', { exact: true })).toHaveValue('2L')
  await page.getByRole('button', { name: 'Igualar taller en todas' }).click()
  await page.getByRole('button', { name: 'Solo el ensamble' }).click()
  await expect(rows.nth(1)).toContainText('E7')
  await expect(rows.nth(1)).not.toContainText('2P (L)')

  await page.getByRole('button', { name: 'Menú de la pieza 2' }).click()
  await page.getByRole('button', { name: 'Agregar capa de ensamble' }).click()
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(2)).toContainText('E7')
  await page.getByRole('button', { name: 'Menú de la pieza 3' }).click()
  await page.getByRole('button', { name: /Eliminar pieza/ }).click()
  await expect(rows).toHaveCount(2)
})

// The template a seller hands a client, and the filled copy coming back: the server reads the
// workbook into rows, which go through the same import as a paste from Excel.
test('la plantilla Excel se descarga y el archivo lleno se importa', async ({ page, api }) => {
  await seedOptimizer(page, [boardMaterial()])
  api.get('/optimize/pieces-template', 'xlsx')
  api.post('/optimize/spreadsheet-rows', {
    sheet: 'Despiece',
    rows: [
      [
        'Material',
        'Largo (mm)',
        'Ancho (mm)',
        'Cantidad',
        'Descripción',
        'Canto',
        'Tipo de canto',
        'Rotar',
      ],
      [`${BOARD.name} (${BOARD.code})`, '720', '560', '2', 'Lateral', '2L1C', 'CS', 'no'],
      [`${BOARD.name} (${BOARD.code})`, '600', '400', '3', 'Repisa', '', '', 'sí'],
    ],
  })

  await page.goto('/preorders/new')
  await page.getByRole('button', { name: 'Acciones' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Plantilla Excel para clientes' }).click()
  expect((await download).suggestedFilename()).toBe('plantilla-despiece.xlsx')

  await page.getByRole('button', { name: 'Acciones' }).click()
  await page.getByRole('button', { name: /Importar \/ Pegar/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Importar piezas' })
  await dialog.getByLabel('…o desde archivo').setInputFiles({
    name: 'despiece-cliente.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from('PK'),
  })
  await expect.poll(() => api.requests('POST', '/optimize/spreadsheet-rows').length).toBe(1)
  await dialog.getByRole('button', { name: 'Agregar 2 piezas' }).click()
  await expect(dialog).toBeHidden()

  await expect(page.getByLabel('Etiqueta de la pieza 1')).toHaveValue('Lateral')
  await expect(page.getByLabel('Canto de la pieza 1', { exact: true })).toHaveValue('2L1C')
  await expect(page.getByLabel('Cantidad de la pieza 2')).toHaveValue('3')
  await expect(page.getByLabel('Canto de la pieza 2', { exact: true })).toHaveValue('—')
})
