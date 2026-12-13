import { test, expect } from './account.fixture';

test('practice shows only cards meeting the chapter threshold', async ({ page, context, account }) => {
  await context.addCookies([{ name: 'homebrew_session', value: account.token,
    url: 'http://127.0.0.1:18745' }]);
  await page.goto('/#/practice');
  const chapters = page.locator('.practice-chapter');
  await expect(chapters).toHaveCount(12);
  await expect(chapters.nth(4)).toContainText('59 kort att öva');
  await expect(chapters.nth(11)).toContainText('50 kort att öva');
  await chapters.nth(11).click();
  const response = page.waitForResponse('/api/practice/chapters/hb-c12/queue');
  await page.getByRole('button', { name: 'Starta övningen' }).click();
  const data = await (await response).json();
  expect(data.cards).toHaveLength(50);
  expect(data.cards.every((card: { score: number }) => card.score >= 47)).toBe(true);
  await expect(page.getByRole('progressbar', { name: 'Kort i kapitlet' })).toHaveAttribute('aria-valuemax', '50');
});

test('practice keyboard shortcuts choose answers, grades and save with Enter', async ({ page, context, account }) => {
  await context.addCookies([{ name: 'homebrew_session', value: account.token,
    url: 'http://127.0.0.1:18745' }]);
  // Fisher-Yates with zero draws places original choices 1, 2, 3, 0 at A-D.
  await page.addInitScript(() => { Math.random = () => 0; });
  const order = [1, 2, 3, 0];
  await page.goto('/#/practice/hb-c01');
  await page.getByRole('button', { name: 'Starta övningen' }).click();
  const grades = ['Again', 'Hard', 'Good', 'Easy'];
  for (let i = 0; i < 4; i++) {
    await expect(page.locator('.practice-answer').first()).toBeEnabled();
    const checked = page.waitForRequest(request => request.url().endsWith('/check'));
    await page.keyboard.press(String(i + 1));
    expect((await checked).postDataJSON()).toEqual({ option: order[i] });
    await expect(page.locator('.practice-feedback')).toBeVisible();
    // Every number now changes the grade, without submitting another answer.
    for (let grade = 0; grade < 4; grade++) {
      await page.keyboard.press(String(grade + 1));
      await expect(page.getByRole('button', { name: grades[grade], exact: true }))
        .toHaveAttribute('aria-pressed', 'true');
    }
    await page.keyboard.press(String(i + 1));
    // Enter must advance even when a different grade button has keyboard focus.
    await page.getByRole('button', { name: 'Hard', exact: true }).focus();
    const reviewed = page.waitForRequest(request => request.url().endsWith('/review'));
    await page.keyboard.press('Enter');
    expect((await reviewed).postDataJSON()).toMatchObject({ option: order[i], grade: i + 1 });
    await expect(page.locator('.practice-feedback')).toHaveCount(0);
  }
});

test('practice shortcuts ignore editing, modifiers, held keys and pending answers', async ({ page, context, account }) => {
  await context.addCookies([{ name: 'homebrew_session', value: account.token,
    url: 'http://127.0.0.1:18745' }]);
  let releaseCheck!: () => void;
  const checkGate = new Promise<void>(resolve => { releaseCheck = resolve; });
  let checks = 0;
  let reviews = 0;
  await page.route('**/check', async route => {
    checks++;
    await checkGate;
    await route.fulfill({ json: { correct: true, correct_option: 0 } });
  });
  page.on('request', request => { if (request.url().endsWith('/review')) reviews++; });
  await page.goto('/#/practice/hb-c01');
  await page.getByRole('button', { name: 'Starta övningen' }).click();
  await expect(page.locator('.practice-answer').first()).toBeEnabled();
  await page.evaluate(() => {
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    input.remove();
    const editor = document.createElement('div');
    editor.contentEditable = 'true';
    document.body.append(editor);
    editor.focus();
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    editor.remove();
    for (const modifiers of [{ ctrlKey: true }, { metaKey: true }, { altKey: true },
      { shiftKey: true }, { repeat: true }, { isComposing: true }]) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, ...modifiers }));
    }
  });
  await expect(page.locator('.practice-answer').first()).toBeEnabled();
  expect(checks).toBe(0);
  await page.keyboard.press('1');
  await expect.poll(() => checks).toBe(1);
  await page.keyboard.press('2');
  await page.keyboard.press('Enter');
  expect(checks).toBe(1);
  expect(reviews).toBe(0);
  releaseCheck();
  await expect(page.getByRole('button', { name: 'Good', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', repeat: true, bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
  });
  await expect(page.getByRole('button', { name: 'Good', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(reviews).toBe(0);
});

test('practice chapter, automatic feedback and persisted FSRS review', async ({ page, context, account }) => {
  await context.addCookies([{ name: 'homebrew_session', value: account.token,
    url: 'http://127.0.0.1:18745' }]);
  await page.goto('/#/practice');
  await expect(page.locator('.practice-chapter')).toHaveCount(12);
  await expect(page.locator('.practice-chapter').first()).toContainText('44 kort att öva');
  await page.locator('.practice-chapter').first().click();
  await page.getByRole('button', { name: 'Starta övningen' }).click();
  await expect(page.locator('.practice-option')).toHaveCount(4);
  const first = await page.locator('.practice-question h2').textContent();
  expect(first?.length).toBeGreaterThan(10);
  await page.locator('.practice-answer').first().click();
  await expect(page.locator('.practice-feedback')).toBeVisible();
  await expect(page.locator('.practice-grades button[aria-pressed="true"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Hard' }).click();
  await expect(page.getByRole('button', { name: 'Hard' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Nästa →' }).click();
  await expect(page.getByRole('progressbar', { name: 'Kort i kapitlet' })).toHaveAttribute('aria-valuetext',
    '1 klara, 43 kvar i omgången, 0 utanför omgången');
  const overview = await context.request.get('/api/practice/overview');
  expect(overview.status()).toBe(200);
  expect((await overview.json()).chapters[0].new).toBe(43);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Starta övningen' })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter(x => x.includes('practice')))).toEqual([]);
});

test('card settings save retention only for the signed-in account', async ({ page, context, account, otherAccount }) => {
  const session = (value: string) => context.addCookies([
    { name: 'homebrew_session', value, url: 'http://127.0.0.1:18745' }
  ]);
  await session(account.token);
  await page.goto('/#/practice');
  await expect(page.getByRole('slider')).toHaveCount(0);
  await page.getByRole('link', { name: 'Kortinställningar' }).press('Enter');
  const slider = page.getByRole('slider', { name: /FSRS/ });
  await expect(slider).toHaveValue('90');
  await slider.press('ArrowRight');
  await page.getByRole('button', { name: 'Spara inställning' }).press('Enter');
  await expect(page.getByRole('status')).toHaveText('Inställningen har sparats.');
  await page.reload();
  await expect(slider).toHaveValue('91');
  await session(otherAccount.token);
  await page.reload();
  await expect(slider).toHaveValue('90');
  await context.clearCookies();
  await page.reload();
  await expect(page.getByText('Logga in för att ändra dina kortinställningar.')).toBeVisible();
  await expect(slider).toHaveCount(0);
});

test('chapter sliders preview counts, save per account and restore the default', async ({ page, context, account, otherAccount }) => {
  const session = (value: string) => context.addCookies([
    { name: 'homebrew_session', value, url: 'http://127.0.0.1:18745' }
  ]);
  await session(account.token);
  await page.goto('/#/practice/settings');
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Poänggräns per kapitel' }) });
  await expect(section.getByRole('slider')).toHaveCount(12);
  const rows = await section.locator('.threshold-row').evaluateAll(elements => elements.map(row => {
    const track = row.querySelector('input')!.getBoundingClientRect();
    const value = row.querySelector('.threshold-value')!.getBoundingClientRect();
    const reset = row.querySelector('button')!.getBoundingClientRect();
    return { top: track.top, right: track.right, valueLeft: value.left, resetLeft: reset.left,
      rowRight: row.getBoundingClientRect().right, contentRight: Math.max(value.right, reset.right) };
  }));
  expect(rows).toHaveLength(12);
  for (const [index, row] of rows.entries()) {
    expect(row.right).toBeLessThanOrEqual(Math.min(row.valueLeft, row.resetLeft));
    expect(row.contentRight).toBeLessThanOrEqual(row.rowRight + 1);
    if (index) expect(row.top - rows[index - 1].top).toBeLessThan(64);
  }
  const counts = section.locator('.threshold-value');
  await expect(counts.first()).toHaveText('41 p · 44 av 44 kort');
  const slider = section.getByRole('slider', { name: /^12\./ });
  await expect(slider).toHaveAttribute('aria-valuetext', '47 poäng · 50 av 103 kort');
  await slider.press('ArrowLeft');
  await expect(counts.last()).toHaveText('46 p · 57 av 103 kort');
  await expect(slider).toHaveAttribute('aria-valuetext', '46 poäng · 57 av 103 kort');
  await expect(slider).toHaveAccessibleDescription('Standard: 47 poäng · 50 kort');
  const save = page.getByRole('button', { name: 'Spara inställning' });
  await save.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Inställningen har sparats.');
  await page.getByRole('link', { name: 'Alla kapitel' }).press('Enter');
  await expect(page.locator('.practice-chapter').last()).toContainText('57 kort att öva');
  await session(otherAccount.token);
  await page.goto('/#/practice/settings');
  await page.reload();
  await expect(slider).toHaveValue('47');
  await session(account.token);
  await page.reload();
  await expect(slider).toHaveValue('46');
  await section.getByRole('button', { name: 'Återställ' }).last().press('Enter');
  await expect(slider).toHaveValue('47');
  await save.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Inställningen har sparats.');
  await page.reload();
  await expect(slider).toHaveValue('47');
});

test('guest practice asks for login without changing account data', async ({ page }) => {
  await page.goto('/#/practice');
  await expect(page.getByRole('button', { name: 'Logga in', exact: true }).last()).toBeVisible();
  await expect(page.locator('.practice-question')).toHaveCount(0);
});

for (const theme of ['light', 'dark']) {
  test(`chapter priorities distinguish due, new, finished and empty decks in ${theme} mode`, async ({ page, context, account }, testInfo) => {
    await context.addCookies([{ name: 'homebrew_session', value: account.token,
      url: 'http://127.0.0.1:18745' }]);
    const preferences = await context.request.patch('/api/state/preferences', {
      headers: { 'X-Study-Request': '1', 'X-Study-User': account.username },
      data: { dark: theme === 'dark' },
    });
    expect(preferences.ok()).toBeTruthy();
    await page.route('**/api/practice/overview', async route => {
      const response = await route.fetch();
      const overview = await response.json();
      // Use real chapter metadata with representative personal study progress.
      Object.assign(overview.chapters[0], { new: 2, due: 3 });
      Object.assign(overview.chapters[1], { new: 8, due: 0 });
      Object.assign(overview.chapters[2], { new: 0, due: 0 });
      Object.assign(overview.chapters[3], { new: 0, due: 0, total: 0 });
      await route.fulfill({ response, json: overview });
    });
    await page.goto('/#/practice');
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    const chapters = page.locator('.practice-chapter');
    await expect(chapters).toHaveCount(12);
    await expect(chapters.nth(0)).toContainText('Repetera först');
    await expect(chapters.nth(0)).toContainText('5 kort att öva');
    await expect(chapters.nth(0)).toContainText('2 nya');
    await expect(chapters.nth(0)).toContainText('3 att repetera');
    await expect(chapters.nth(1)).toContainText('Nya kort');
    await expect(chapters.nth(1)).toContainText('8 kort att öva');
    await expect(chapters.nth(2)).toContainText('Klart för nu');
    await expect(chapters.nth(2)).toContainText('0 kort att öva');
    await expect(chapters.nth(3)).toContainText('Inga kort');

    const accents = await chapters.evaluateAll(links => links.slice(0, 4)
      .map(link => getComputedStyle(link).borderInlineStartColor));
    expect(new Set(accents).size).toBe(4);
    await expect(chapters.nth(0).getByText('3 att repetera')).toHaveCSS('color', accents[0]);
    await expect(chapters.nth(0).getByText('2 nya')).toHaveCSS('color', accents[1]);
    await expect(chapters.nth(1).getByText('0 att repetera')).toHaveCSS('color', accents[3]);
    await expect(chapters.nth(2).getByText('0 nya')).toHaveCSS('color', accents[3]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`practice-${theme}.png`), fullPage: true });

    // The priority treatment preserves keyboard navigation to the chapter.
    await chapters.nth(0).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/practice\/hb-c01$/);
    await expect(page.getByRole('button', { name: 'Starta övningen' })).toBeVisible();
  });
}

test('card translations sit beside desktop cards or overlay the mobile bottom', async ({ page, context, account }, testInfo) => {
  await context.addCookies([{ name: 'homebrew_session', value: account.token,
    url: 'http://127.0.0.1:18745' }]);
  await page.route('**/api/practice/chapters/hb-c01/queue', async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.cards = data.cards.filter((card: { id: string }) => card.id === 'hb-c01-arstider-0002');
    await route.fulfill({ response, json: data });
  });
  await page.goto('/#/practice/hb-c01');
  await page.getByRole('button', { name: 'Starta övningen' }).click();
  const correct = page.locator('.practice-option').filter({ hasText: 'inte går ner' });
  const word = correct.getByRole('button', { name: 'solen', exact: true });
  await word.click();
  const panel = page.locator('.translation-panel');
  await expect(panel).toContainText('солнце');
  await expect(page.locator('.practice-feedback')).toHaveCount(0);
  await expect(page.getByText('Välj det här svaret')).toHaveCount(0);
  const viewport = page.viewportSize()!;
  const box = (await panel.boundingBox())!;
  if (viewport.width > 1000) {
    const card = (await page.locator('.practice-question').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(card.x + card.width);
    expect(box.y).toBeLessThan(card.y + 50);
  } else {
    const sheet = (await page.locator('.practice-translation-view').boundingBox())!;
    expect(sheet.height).toBeCloseTo((viewport.height - 44) / 2, 0);
    expect(sheet.y).toBeGreaterThan(viewport.height / 2 - 1);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('card-translation.png') });
  await page.getByRole('button', { name: 'Stäng översättningen' }).click();
  await expect(word).toBeFocused();
  const choose = correct.locator('.practice-answer');
  expect((await choose.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await choose.click();
  await expect(page.locator('.practice-feedback')).toContainText('Rätt svar!');
  await expect(choose.locator('.bi-check-lg')).toHaveCount(1);
  if (viewport.width <= 1000) {
    const next = (await page.getByRole('button', { name: 'Nästa →' }).boundingBox())!;
    expect(next.y + next.height).toBeLessThanOrEqual(viewport.height);
    await expect(page.locator('.practice-option:visible')).toHaveCount(1);
    await page.getByRole('button', { name: 'Visa alla svar', exact: true }).click();
    await expect(page.locator('.practice-option:visible')).toHaveCount(4);
    await expect(page.locator('.practice-card-viewport')).toHaveCSS('overflow-y', 'auto');
    const expandedNext = (await page.getByRole('button', { name: 'Nästa →' }).boundingBox())!;
    expect(expandedNext.y + expandedNext.height).toBeLessThanOrEqual(viewport.height);
    await page.getByRole('button', { name: 'Visa färre svar', exact: true }).click();
    await expect(page.locator('.practice-option:visible')).toHaveCount(1);
  }
  await word.click();
  await expect(panel).toBeVisible();
  if (viewport.width <= 1000) {
    const sheet = (await page.locator('.practice-translation-view').boundingBox())!;
    const grading = (await page.locator('.practice-grading').boundingBox())!;
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(grading.y + 1);
    await page.getByRole('button', { name: 'Nästa →' }).click();
    await expect(page.locator('.practice-finished')).toBeVisible();
  }
});

test('progress partitions chapter cards and keeps tiny-zone labels separate', async ({ page, context, account }) => {
  await context.addCookies([{ name: 'homebrew_session', value: account.token,
    url: 'http://127.0.0.1:18745' }]);
  await page.route('**/api/practice/chapters/hb-c01/queue', async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.cards = data.cards.slice(0, 1);
    await route.fulfill({ response, json: data });
  });
  await page.goto('/#/practice/hb-c01');
  await page.getByRole('button', { name: 'Starta övningen' }).click();
  const progress = page.getByRole('progressbar', { name: 'Kort i kapitlet' });
  await expect(progress).toHaveAttribute('aria-valuetext', '0 klara, 1 kvar i omgången, 43 utanför omgången');
  for (const grade of ['Again', 'Hard']) {
    await page.locator('.practice-answer').first().click();
    await expect(page.locator('.practice-feedback')).toBeVisible();
    await page.getByRole('button', { name: grade, exact: true }).click();
    await page.getByRole('button', { name: 'Nästa →' }).click();
    await expect(progress).toHaveAttribute('aria-valuetext', grade === 'Again'
      ? '0 klara, 1 kvar i omgången, 43 utanför omgången'
      : '1 klara, 0 kvar i omgången, 43 utanför omgången');
  }
  await expect(page.locator('.practice-finished')).toBeVisible();
  const labels = await page.locator('.practice-progress-labels > div').evaluateAll(elements =>
    elements.map(element => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, width: element.clientWidth, scroll: element.scrollWidth };
    }));
  expect(labels[0].right).toBeLessThan(labels[1].left);
  expect(labels[1].right).toBeLessThan(labels[2].left);
  for (const label of labels) expect(label.scroll).toBeLessThanOrEqual(label.width);
});

test('shuffled retries preserve original answer indices in statistics', async ({ page, context, account }) => {
  await context.addCookies([{ name: 'homebrew_session', value: account.token,
    url: 'http://127.0.0.1:18745' }]);
  const id = 'hb-c01-arstider-0002';
  await page.route('**/api/practice/chapters/hb-c01/queue', async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.cards = data.cards.filter((card: { id: string }) => card.id === id);
    await route.fulfill({ response, json: data });
  });
  await page.goto('/#/practice/hb-c01');
  await page.evaluate(() => { Math.random = () => 0; });
  await page.getByRole('button', { name: 'Starta övningen' }).click();
  const options = page.locator('.practice-option');
  await expect(options.first()).toContainText('inte går upp');
  // Simulate Num Lock on. Playwright sends End for the physical Numpad1 key.
  await page.locator('body').dispatchEvent('keydown', { key: '1', code: 'Numpad1', location: 3 });
  await expect(page.locator('.practice-feedback')).toContainText('Rätt svar: D');
  await expect(options.last()).toHaveClass(/is-correct/);
  await page.evaluate(() => { Math.random = () => 0.99; });
  await page.keyboard.press('Enter');
  await expect(options.first()).toContainText('inte går ner');
  await page.getByRole('button', { name: 'Välj svar A', exact: true }).click();
  await expect(page.locator('.practice-feedback')).toContainText('Rätt svar!');
  await page.keyboard.press('Enter');
  await expect(page.locator('.practice-finished')).toBeVisible();
  const stats = await context.request.get('/api/practice/cards/' + id + '/stats');
  expect(await stats.json()).toMatchObject({
    total: 2, correct: 1, incorrect: 1,
    events: [
      { kind: 'retry', option: 0, correct_option: 0, correct: 1, final_grade: 3 },
      { kind: 'normal', option: 1, correct_option: 0, correct: 0, final_grade: 1 },
    ],
  });
});
