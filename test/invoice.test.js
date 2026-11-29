const assert = require('node:assert/strict');
const test = require('node:test');
const invoice = require('../lib/invoice');
const reports = require('../lib/reports');

const order1002 = {
  id: 1002,
  coupon: 'SAVE10',
  items: [{ name: 'Rice', sku: 'RICE', hsn: '1006', price: 1020, qty: 1 }],
  subtotal: 1020,
  discount: 102,
  tax: 45.90,
  total: 963.90
};

const order1008 = {
  id: 1008,
  customer: 'Retail & Co',
  items: [{ name: 'Packaged <Tea>', hsn: '0902', price: 80.25, qty: 4 }],
  subtotal: 321,
  discount: 0,
  tax: 57.78,
  total: 378.78
};

test('order #1002 applies the HSN rate after SAVE10', () => {
  assert.deepEqual(invoice.computeInvoiceFigures(order1002), {
    subtotal: 1020,
    discount: 102,
    tax: 45.90,
    cgst: 22.95,
    sgst: 22.95,
    total: 963.90,
    rows: [{
      name: 'Rice',
      sku: 'RICE',
      hsn: '1006',
      qty: 1,
      price: 1020,
      gstPercent: 5,
      line: 1020,
      lineTax: 45.90
    }]
  });
});

test('SAVE10 caps the discount at 150 on a 2240 basket', () => {
  const order = {
    id: 1004,
    coupon: 'SAVE10',
    items: [{ name: 'Ghee', hsn: '0405', price: 1120, qty: 2 }],
    subtotal: 2240,
    discount: 150,
    tax: 250.80,
    total: 2340.80
  };

  const { discount, tax, total } = invoice.computeInvoiceFigures(order);
  assert.equal(discount, 150);
  assert.equal(tax, 250.80);
  assert.equal(total, 2340.80);
});

test('uncouponed mixed HSN lines keep their 5% and 12% GST rates', () => {
  const order = {
    items: [
      { name: 'Rice', hsn: '1006', price: 100, qty: 2 },
      { name: 'Ghee', hsn: '0405', price: 250, qty: 1 }
    ],
    subtotal: 450,
    discount: 0,
    tax: 40,
    total: 490
  };

  const { discount, tax, total, rows } = invoice.computeInvoiceFigures(order);
  assert.equal(discount, 0);
  assert.equal(tax, 40);
  assert.equal(total, 490);
  assert.deepEqual(rows.map(row => [row.gstPercent, row.lineTax]), [[5, 10], [12, 30]]);
});

test('the flat coupon reduces the taxable amount before GST', () => {
  const order = {
    coupon: 'FLAT50',
    items: [{ name: 'Tea', hsn: '0902', gstRate: 18, price: 320, qty: 1 }],
    subtotal: 320,
    discount: 50,
    tax: 48.60,
    total: 318.60
  };

  const { discount, tax, total } = invoice.computeInvoiceFigures(order);
  assert.equal(discount, 50);
  assert.equal(tax, 48.60);
  assert.equal(total, 318.60);
});

test('the uncouponed 18% order agrees with checkout and splits its GST evenly', () => {
  const { subtotal, tax, cgst, sgst, discount, total } = invoice.computeInvoiceFigures(order1008);
  assert.deepEqual({ subtotal, tax, cgst, sgst, discount, total }, {
    subtotal: 321,
    tax: 57.78,
    cgst: 28.89,
    sgst: 28.89,
    discount: 0,
    total: 378.78
  });
});

test('printable order #1002 shows the billed amounts without a discrepancy warning', () => {
  const html = invoice.render(order1002);

  assert.match(html, /INV-1002/);
  assert.match(html, /Coupon Discount \(SAVE10\)<\/td><td[^>]*>[^<]*102\.00<\/td>/);
  assert.match(html, /Total GST\)<\/td><td[^>]*>[^<]*45\.90<\/td>/);
  assert.match(html, /Invoice Total<\/td><td[^>]*>[^<]*963\.90<\/td>/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice:/);
});

test('a matching invoice prints without a warning and escapes display text', () => {
  const html = invoice.render(order1008);

  assert.match(html, /Retail &amp; Co/);
  assert.match(html, /Packaged &lt;Tea&gt;/);
  assert.match(html, /Invoice Total[^\n]*378\.78/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice:/);
});

test('reconciliation still flags a recorded GST discrepancy when the grand total agrees', () => {
  const sameTotalOrder = {
    id: 1003,
    coupon: 'SAVE10',
    items: [{ name: 'Tea', hsn: '0902', price: 1000, qty: 1 }],
    subtotal: 1000,
    discount: 100,
    tax: 161,
    total: 1062
  };

  const result = reports.getGstReconciliation({ orders: [order1002, sameTotalOrder, order1008] });
  assert.equal(result.totalChecked, 3);
  assert.equal(result.mismatchCount, 1);
  assert.equal(result.totalDelta, 0);
  assert.deepEqual(
    result.rows.map(row => [row.orderId, row.delta, row.invoiceTax, row.matched]),
    [
      [1002, 0, 45.90, true],
      [1003, 0, 162, false],
      [1008, 0, 57.78, true]
    ]
  );
});

test('REGRESSION: a capped SAVE10 discount is apportioned across GST slabs', () => {
  const order = {
    coupon: 'SAVE10',
    items: [
      { name: 'Rice', hsn: '1006', price: 1200, qty: 1 },
      { name: 'Ghee', hsn: '0405', price: 1040, qty: 1 }
    ]
  };

  const { subtotal, discount, tax, cgst, sgst, total, rows } = invoice.computeInvoiceFigures(order);
  assert.deepEqual({ subtotal, discount, tax, cgst, sgst, total }, {
    subtotal: 2240,
    discount: 150,
    tax: 172.42,
    cgst: 86.21,
    sgst: 86.21,
    total: 2262.42
  });
  assert.deepEqual(rows.map(row => [row.gstPercent, row.line, row.lineTax]), [
    [5, 1200, 55.98],
    [12, 1040, 116.44]
  ]);
});

test('the printable invoice still warns when the saved total genuinely differs', () => {
  const underbilled = invoice.render({ ...order1008, total: 377.78 });
  const overbilled = invoice.render({ ...order1008, total: 379.78 });

  assert.match(underbilled, /Accountant Reconciliation Notice:[^<]*<\/strong>[^<]*by \+[^<]*1\.00\./);
  assert.match(overbilled, /Accountant Reconciliation Notice:[^<]*<\/strong>[^<]*by -[^<]*1\.00\./);
});
