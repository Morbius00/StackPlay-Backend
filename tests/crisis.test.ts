/*! Copyright (c) 2026 Raj Saha. All rights reserved.
 *  StackPlay Crisis mode. NOT open source and NOT covered by the AGPL. See LICENSE-CRISIS.md.
 *  SPDX-License-Identifier: LicenseRef-StackPlay-Crisis */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

describe('solved incidents', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    t = await setup();
  });
  afterAll(() => t.close());

  it('needs a signed-in person', async () => {
    expect((await t.guest.get('/crisis/solves')).status).toBe(401);
  });

  it('keeps the best play of each case, for that person only', async () => {
    const a = await t.user('Asha');
    const save = (score: number) => a.post('/crisis/solves').send({ caseId: 'dinner-rush', score, seconds: 40 });
    expect((await save(70)).body.solves).toMatchObject([{ caseId: 'dinner-rush', score: 70 }]);
    expect((await save(90)).body.solves[0].score).toBe(90);
    expect((await save(50)).body.solves[0].score).toBe(90);
    const b = await t.user('Ben');
    expect((await b.get('/crisis/solves')).body.solves).toEqual([]);
  });

  it('refuses nonsense', async () => {
    const a = await t.user();
    for (const body of [{ caseId: '../x', score: 50, seconds: 10 }, { caseId: 'ok', score: 101, seconds: 10 }, { caseId: 'ok' }]) {
      expect((await a.post('/crisis/solves').send(body)).status).toBe(400);
    }
  });
});
