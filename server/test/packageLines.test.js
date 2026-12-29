import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { packageLines, POSTINGS } from '../utils/packages.js';
import { invoiceTaxes } from '../utils/invoiceTaxes.js';

const pkg = (over = {}) => ({ id: 'p1', code: 'BKF', name: 'Breakfast', price: 15, posting: 'per_person', taxable: true, ...over });

describe('packageLines', () => {
  test('knows its three ways of posting', () => {
    assert.deepEqual(POSTINGS, ['per_night', 'per_person', 'per_stay']);
  });

  test('per person charges every adult for every night', () => {
    const [line] = packageLines([pkg()], { nights: 3, adults: 2 });
    assert.deepEqual([line.quantity, line.unitPrice, line.total, line.description], [6, 15, 90, 'Breakfast']);
  });

  test('per night charges once a night however many adults', () => {
    const [line] = packageLines([pkg({ posting: 'per_night', price: 40 })], { nights: 3, adults: 2 });
    assert.deepEqual([line.quantity, line.total], [3, 120]);
  });

  test('per stay charges once', () => {
    const [line] = packageLines([pkg({ posting: 'per_stay', price: 60 })], { nights: 3, adults: 2 });
    assert.deepEqual([line.quantity, line.total], [1, 60]);
  });

  test('keeps cents and carries the package id and whether SST applies', () => {
    const [line] = packageLines([pkg({ price: 12.345, posting: 'per_night', taxable: false })], { nights: 3, adults: 1 });
    assert.equal(line.total, 37.04);
    assert.deepEqual([line.packageId, line.taxable], ['p1', false]);
  });

  test('no packages gives no lines, and a package with no price gives none', () => {
    assert.deepEqual(packageLines([], { nights: 2, adults: 2 }), []);
    assert.deepEqual(packageLines([pkg({ price: 0 })], { nights: 2, adults: 2 }), []);
  });

  test('refuses a posting it does not know', () => {
    assert.throws(() => packageLines([pkg({ posting: 'whenever' })], { nights: 1, adults: 1 }), /posting/i);
  });
});

describe('SST on packages', () => {
  const settings = { taxRate: 0, sstRate: 8, tourismTaxPerNight: 0 };
  test('taxable package charges join the room charge as the SST base', () => {
    const t = invoiceTaxes({ subtotal: 300, roomCharge: 200, taxablePackages: 60, nights: 2, nationality: 'Malaysia', settings });
    assert.equal(t.sstAmount, 20.8);
    assert.equal(t.total, 320.8);
  });
  test('without taxable packages SST is unchanged', () => {
    const t = invoiceTaxes({ subtotal: 200, roomCharge: 200, nights: 2, nationality: 'Malaysia', settings });
    assert.equal(t.sstAmount, 16);
  });
});
