/// <reference lib="dom" />
/**
 * Voice agent view (#95) end to end, against `vite preview`, with a fake voice loop instead of voice/monitor.py:
 * the loop's state lives here in the test (like the real loop holds it), every tab's event stream gets a replay of it
 * on connect and every event after, and the desk buttons (POST /voice-desk/answer | hangup | confirm | calls/done)
 * change it. Two tabs of one browser: one on the Voice agent view, one on the assessment; and a call opened from the
 * callback queue into the counter (the landing view). Fictional data only.
 */
import AxeBuilder from '@axe-core/playwright';
import { atRest } from './settle';
import { expect, test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';
import { escapeRe, h1, mockApi, nav, noBackend, tr, type Locale } from './support';

const L: Locale = 'de-CH';

type DeskEvent = { type: string; [key: string]: unknown };

const ENTRY = {
  id: 'e0000001',
  received_at: '2026-12-05T09:15:00',
  language: 'de',
  vaccines: ['influenza'],
  patient: { canton: 'ZH', age_years: 67 },
  complete: true,
  open_question: null,
  headline: null,
  engine: [],
};

/** The voice loop's state, as voice/monitor.py's Hub keeps it, and the pages listening to it. */
class FakeLoop {
  calls: Array<typeof ENTRY> = [ENTRY];
  idle: DeskEvent | null = { type: 'standby', ringing: false };
  events: DeskEvent[] = [];
  pages: Page[] = [];
  posts: Array<{ name: string; body: unknown }> = [];

  snapshot(): DeskEvent[] {
    return [...(this.calls.length ? [{ type: 'inbox', calls: this.calls }] : []), ...(this.idle ? [this.idle] : []), ...this.events];
  }

  async publish(e: DeskEvent) {
    if (e.type === 'standby') this.idle = e;
    else if (e.type === 'call_started') [this.idle, this.events] = [null, [e]];
    else if (e.type === 'call_ended') this.events = [];
    else if (e.type !== 'inbox') this.events.push(e);
    for (const p of this.pages) await p.evaluate((ev) => (window as any).__deskPush(ev), e);
  }

  async route(route: Route) {
    const req = route.request();
    const name = new URL(req.url()).pathname.replace(/^\/voice-desk\//, '');
    if (req.method() !== 'POST') return route.fulfill({ status: 404, body: '' });
    const body = JSON.parse(req.postData() || '{}');
    this.posts.push({ name, body });
    await route.fulfill({ status: 204, body: '' });
    if (name === 'answer') {
      await this.publish({ type: 'call_started', lang: 'de', canton: 'ZH', brain: 'llm', mode: 'text', turn: 0 });
      await this.publish({ type: 'assistant_said', text: 'Grüezi, hier ist die Vorabklärung der Apotheke.', turn: 0 });
    } else if (name === 'confirm') {
      await this.publish({ type: 'operator', action: body.line ? 'corrected' : 'confirmed', fields: {}, turn: 1 });
    } else if (name === 'hangup') {
      await this.publish({ type: 'call_ended' });
      this.calls = [...this.calls, { ...ENTRY, id: 'e0000002', received_at: '2026-12-05T09:30:00', vaccines: ['herpes_zoster'] }];
      await this.publish({ type: 'inbox', calls: this.calls });
      await this.publish({ type: 'standby', ringing: false });
    } else if (name === 'calls/done') {
      this.calls = this.calls.filter((c) => c.id !== body.id);
      await this.publish({ type: 'inbox', calls: this.calls });
    }
  }
}

/** EventSource in the page, fed by the fake loop: a replay on open, then every published event. */
function fakeEventSource() {
  const live = new Set<any>();
  class FakeEventSource {
    readyState = 0;
    onopen: ((e: Event) => void) | null = null;
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    constructor(public url: string) {
      void (window as any).__deskSnapshot().then((events: unknown[]) => {
        if (this.readyState === 2) return;
        this.readyState = 1;
        live.add(this);
        this.onopen?.(new Event('open'));
        for (const e of events) this.emit(e);
      });
    }
    emit(e: unknown) {
      this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(e) }));
    }
    close() {
      this.readyState = 2;
      live.delete(this);
    }
  }
  (window as any).EventSource = FakeEventSource;
  (window as any).__deskPush = (e: unknown) => live.forEach((s) => s.emit(e));
}

async function withLoop(context: BrowserContext, loop: FakeLoop) {
  await context.exposeFunction('__deskSnapshot', () => loop.snapshot());
  await context.addInitScript(fakeEventSource);
  await context.route('**/voice-desk/**', (route) => loop.route(route));
}

const voiceNav = (page: Page) => nav(page, L).getByRole('button', { name: new RegExp(`^${escapeRe(tr(L, 'nav.voice'))}`) });
const badge = (page: Page) => voiceNav(page).getByTestId('voice-badge');
const caller = (time: string) => tr(L, 'incomingCalls.caller', { time });
/** The heading of the view on screen. */
const viewH1 = (page: Page) => page.locator('main > div:not([hidden]) h1');

/**
 * Reaches `target` the way a keyboard user does: focus starts at `from`, then Tab until the target has focus (a
 * control outside the tab order, or behind a trap, is never reached and the test fails).
 */
async function tabTo(page: Page, from: Locator, target: Locator, max = 60) {
  await from.focus();
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

/** Text in the view on screen (the other views stay mounted, hidden). */
const shown = (page: Page, text: string) => page.getByText(text).filter({ visible: true });

test.describe('Voice agent', () => {
  test('says the agent is off when /voice-desk does not answer: no error, no badge, quiet backoff', async ({ page }) => {
    await noBackend(page);
    const tries: number[] = [];
    await page.route('**/voice-desk/**', (r) => {
      tries.push(Date.now());
      return r.fulfill({ status: 502, body: '' });
    });
    const logged: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') logged.push(`${m.text()} @ ${m.location().url}`);
    });
    await page.goto('/');
    await voiceNav(page).click();
    await expect(h1(page, L, 'voiceAgent.title')).toBeVisible();
    await expect(page.getByRole('heading', { name: tr(L, 'voiceAgent.offTitle') })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(badge(page)).toHaveCount(0);
    // #88's backoff: one try at load, the next after 5 s, none in between (a retry in between would be the second try,
    // less than 5 s after the first); the app itself logs nothing about it
    await expect.poll(() => tries.length, { timeout: 10_000 }).toBe(2);
    expect(tries[1]! - tries[0]!).toBeGreaterThanOrEqual(4500);
    // the browser's own network line, once per try (it reaches the test after the request did, so wait for it); the
    // app logs nothing (no warning, no error, no stack)
    await expect.poll(() => logged.filter((line) => line.includes('/voice-desk/')).length).toBe(tries.length);
    expect(logged.filter((line) => !line.startsWith('Failed to load resource'))).toEqual([]);
    expect(logged.filter((line) => line.includes('/voice-desk/'))).toHaveLength(tries.length);
  });

  test('opens a call from the queue into the counter: fresh /api/decide, keyboard only, axe-clean, Called back', async ({
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium');
    const loop = new FakeLoop();
    await withLoop(context, loop);
    const page = await context.newPage();
    loop.pages = [page];
    const api = await mockApi(page);
    await page.goto('/');
    // the counter is the landing view; its queue lists the call
    await expect(nav(page, L).getByRole('button', { name: tr(L, 'nav.counter') })).toHaveAttribute('aria-current', 'page');
    const queue = page.getByRole('region', { name: tr(L, 'incomingCalls.title') }).filter({ visible: true });
    await expect(queue.getByText(caller('09:15'))).toBeVisible();

    // open it with the keyboard: Tab from the top of the view to the row's Open button, then Enter
    await tabTo(page, viewH1(page), queue.getByRole('button', { name: tr(L, 'incomingCalls.open') }));
    await page.keyboard.press('Enter');
    const origin = page.getByRole('region', { name: 'Aus Telefonanruf 09:15' });
    await expect(origin).toBeVisible();
    await expect(origin).toContainText('Am Telefon wurden alle Fragen beantwortet.');
    // announced: a polite live region, present before the call was opened, now names it
    await expect(page.locator('[aria-live="polite"]').filter({ hasText: /^Aus Telefonanruf 09:15$/ })).toHaveCount(1);
    // the answers come from a new /api/decide run with the call's facts
    await expect.poll(() => api.decide.length).toBeGreaterThan(0);
    expect(api.decide[0]).toMatchObject({ language: 'de', vaccines: ['influenza'], patient: { canton: 'ZH', age_years: 67 } });
    await expect(page.locator('.cx-answer-word').first()).toBeVisible();

    // accessibility of the counter holding a phone call (WCAG 2.2 AA, serious and critical)
    await atRest(page);
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    const severe = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(severe.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

    // no booklet with a call: continue without it, by keyboard
    await origin.getByRole('button', { name: 'Ohne Impfausweis weiter' }).press('Enter');
    await expect(origin).toContainText('Ohne Impfausweis, bis die Person ihn bringt.');

    // the form holds the same call
    await nav(page, L).getByRole('button', { name: tr(L, 'nav.assessment') }).press('Enter');
    await expect(page.getByLabel(new RegExp(`^${escapeRe(tr(L, 'patient.ageYears.label'))}`))).toHaveValue('67');

    // Called back, by keyboard, on the counter: the row goes, the case stays
    await nav(page, L).getByRole('button', { name: tr(L, 'nav.counter') }).press('Enter');
    await tabTo(page, viewH1(page), queue.getByRole('button', { name: tr(L, 'incomingCalls.calledBack') }));
    await page.keyboard.press('Enter');
    await expect(page.getByText(caller('09:15'), { exact: true })).toHaveCount(0);
    expect(loop.posts).toContainEqual({ name: 'calls/done', body: { id: ENTRY.id } });
    await expect(origin).toBeVisible();
    // the queue is empty: focus went to the view's heading (not lost to the page), and a status line said so
    await expect(viewH1(page)).toBeFocused();
    await expect(
      page.getByRole('status').filter({ hasText: tr(L, 'incomingCalls.cleared', { caller: caller('09:15') }) }),
    ).toHaveCount(1);

    const state = await page.evaluate(() => ({
      local: Object.keys(localStorage).filter((k) => k !== 'vaxguide.language'),
      session: sessionStorage.length,
      search: location.search,
      hash: location.hash,
    }));
    expect(state).toEqual({ local: [], session: 0, search: '', hash: '' });
    // and no IndexedDB database either
    expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  });

  test('asks before a call replaces a case the pharmacist started; Cancel keeps it, Open call replaces it', async ({
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium');
    const loop = new FakeLoop();
    await withLoop(context, loop);
    const page = await context.newPage();
    loop.pages = [page];
    const api = await mockApi(page);
    await page.goto('/');
    const queue = page.getByRole('region', { name: tr(L, 'incomingCalls.title') }).filter({ visible: true });
    await expect(queue.getByText(caller('09:15'))).toBeVisible();

    // a question typed at the counter, not yet sent
    const ask = page.locator('textarea').filter({ visible: true }).first();
    await ask.fill('Mann, 30, Bern, FSME?');
    await queue.getByRole('button', { name: tr(L, 'incomingCalls.open') }).click();
    const dialog = page.getByRole('dialog', { name: tr(L, 'incomingCalls.replace.title') });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(tr(L, 'incomingCalls.replace.body'));
    // the dialog is axe-clean too
    await atRest(page);
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    const severe = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(severe.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

    // Cancel: nothing replaced, nothing sent, focus back on Open
    await dialog.getByRole('button', { name: tr(L, 'incomingCalls.replace.cancel') }).press('Enter');
    await expect(dialog).toBeHidden();
    await expect(ask).toHaveValue('Mann, 30, Bern, FSME?');
    await expect(queue.getByRole('button', { name: tr(L, 'incomingCalls.open') })).toBeFocused();
    expect(api.decide).toHaveLength(0);

    // Open again and confirm: the call becomes the case
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: tr(L, 'incomingCalls.replace.confirm') }).press('Enter');
    await expect(page.getByRole('region', { name: 'Aus Telefonanruf 09:15' })).toBeVisible();
    await expect.poll(() => api.decide.length).toBeGreaterThan(0);
    expect(api.decide[0]).toMatchObject({ patient: { canton: 'ZH', age_years: 67 } });

    // an opened call that is still as it came is replaced by the next one without asking
    loop.calls = [ENTRY, { ...ENTRY, id: 'e0000003', received_at: '2026-12-05T09:45:00' }];
    await loop.publish({ type: 'inbox', calls: loop.calls });
    await queue
      .getByRole('listitem')
      .filter({ hasText: caller('09:45') })
      .getByRole('button', { name: tr(L, 'incomingCalls.open') })
      .click();
    await expect(page.getByRole('region', { name: 'Aus Telefonanruf 09:45' })).toBeVisible();
    await expect(dialog).toBeHidden();
  });

  test('two tabs: answer, follow and hang up in one while the assessment is used in the other', async ({ context, browserName }) => {
    test.skip(browserName !== 'chromium');
    const loop = new FakeLoop();
    await withLoop(context, loop);
    const desk = await context.newPage();
    const form = await context.newPage();
    loop.pages = [desk, form];
    for (const p of [desk, form]) {
      await noBackend(p);
      await p.goto('/');
      await expect(badge(p)).toHaveText(/1/);
    }

    // tab 1: the Voice agent view; tab 2 goes to the assessment
    await nav(form, L).getByRole('button', { name: tr(L, 'nav.assessment') }).click();
    await expect(h1(form, L, 'assessment.title')).toBeVisible();
    await voiceNav(desk).click();
    await expect(h1(desk, L, 'voiceAgent.title')).toBeVisible();
    await expect(desk.getByRole('heading', { name: tr(L, 'voiceAgent.standbyTitle') })).toBeVisible();
    await expect(shown(desk, caller('09:15'))).toBeVisible();

    await loop.publish({ type: 'standby', ringing: true });
    for (const p of [desk, form]) await expect(badge(p)).toHaveAttribute('data-badge', 'ringing');

    // answer and hang up by keyboard: Tab from the view's heading, then Enter
    await tabTo(desk, viewH1(desk), desk.getByRole('button', { name: tr(L, 'voiceAgent.answer') }));
    await desk.keyboard.press('Enter');
    await expect(desk.getByRole('heading', { name: tr(L, 'voiceAgent.status.call') })).toBeVisible();
    const log = desk.getByRole('log');
    await expect(log.getByText('Grüezi, hier ist die Vorabklärung der Apotheke.')).toBeVisible();
    for (const p of [desk, form]) await expect(badge(p)).toHaveText(/1/);

    // the second tab works on the assessment meanwhile
    await form.getByLabel(new RegExp(`^${escapeRe(tr(L, 'patient.ageYears.label'))}`)).fill('48');

    await loop.publish({ type: 'caller_heard', text: 'Ich bin 67 und möchte die Grippeimpfung.', removed: false, turn: 1 });
    await loop.publish({
      type: 'facts',
      stage: 'sent',
      turn: 1,
      fields: [
        { field: 'vaccines', value: ['influenza'], source: 'reader' },
        { field: 'age_years', value: 67, source: 'reader+llm' },
      ],
    });
    await loop.publish({ type: 'engine_question', id: 'pregnant', text: 'Sind Sie schwanger?', options: ['Ja', 'Nein'], turn: 1 });
    await loop.publish({ type: 'operator_needed', notes: ['Bitte prüfen.'], fields: { age_years: 67 }, error: null });
    await expect(log.getByText('Ich bin 67 und möchte die Grippeimpfung.')).toBeVisible();
    await expect(desk.getByRole('table')).toContainText(tr(L, 'voiceAgent.source.reader_llm'));
    await expect(shown(desk, 'Sind Sie schwanger?')).toBeVisible();

    // accessibility of the view during a call, with the Operator box open (WCAG 2.2 AA, serious and critical)
    await atRest(desk);
    const axe = await new AxeBuilder({ page: desk }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    const severe = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(severe.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

    // a tab opened mid-call rebuilds the same picture from the loop
    const late = await context.newPage();
    loop.pages.push(late);
    await noBackend(late);
    await late.goto('/');
    await voiceNav(late).click();
    await expect(late.getByRole('log').getByText('Ich bin 67 und möchte die Grippeimpfung.')).toBeVisible();
    await expect(late.getByRole('textbox', { name: tr(L, 'voiceAgent.operator.label') })).toBeVisible();

    // Operator: Tab to the line, Enter alone confirms
    await tabTo(desk, viewH1(desk), desk.getByRole('textbox', { name: tr(L, 'voiceAgent.operator.label') }));
    await desk.keyboard.press('Enter');
    await expect(log.getByText(tr(L, 'voiceAgent.note.confirmed'))).toBeVisible();
    await expect(late.getByRole('textbox', { name: tr(L, 'voiceAgent.operator.label') })).toHaveCount(0);

    await tabTo(desk, viewH1(desk), desk.getByRole('button', { name: tr(L, 'voiceAgent.hangup') }));
    await desk.keyboard.press('Enter');
    await expect(desk.getByRole('heading', { name: tr(L, 'voiceAgent.standbyTitle') })).toBeVisible();
    expect(loop.posts.map((p) => p.name)).toEqual(['answer', 'confirm', 'hangup']);
    expect(loop.posts[1].body).toEqual({ line: '' });

    // the finished call is in the callback queue of both tabs: the Voice agent view and the assessment
    await expect(shown(desk, caller('09:30'))).toBeVisible();
    await expect(h1(form, L, 'assessment.title')).toBeVisible();
    await expect(shown(form, caller('09:30'))).toBeVisible();
    for (const p of [desk, form]) await expect(badge(p)).toHaveText(/2/);
    // the assessment kept its input
    await expect(form.getByLabel(new RegExp(`^${escapeRe(tr(L, 'patient.ageYears.label'))}`))).toHaveValue('48');

    // and on the counter view
    await form.getByRole('button', { name: tr(L, 'nav.counter') }).click();
    await expect(shown(form, caller('09:30'))).toBeVisible();

    // ticked off in one tab, gone in all
    await desk
      .getByRole('listitem')
      .filter({ hasText: caller('09:15'), visible: true })
      .getByRole('button', { name: tr(L, 'incomingCalls.calledBack') })
      .click();
    for (const p of [desk, form, late]) await expect(p.getByText(caller('09:15'), { exact: true })).toHaveCount(0);

    // nothing in storage, nothing in the URL
    for (const p of [desk, form]) {
      const state = await p.evaluate(() => ({
        local: Object.keys(localStorage).filter((k) => k !== 'vaxguide.language'),
        session: sessionStorage.length,
        search: location.search,
      }));
      expect(state).toEqual({ local: [], session: 0, search: '' });
    }
  });
});
