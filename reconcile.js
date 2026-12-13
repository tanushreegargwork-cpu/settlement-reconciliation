/*
 * reconcile.js - marketplace settlement checks.
 *
 * Two files in: the seller's order sheet, and the marketplace's payment report.
 * One table out: what matched, what was paid, what came back, and which lines
 * fail which check.
 *
 * No dependencies. Runs in the browser and in node.
 */
(function (root) {
  "use strict";

  var TAX = 0.18;        // standard rate applied to every charge
  var TOLERANCE = 0.01;  // rupee tolerance on money comparisons

  function parseCSV(text) {
    var rows = [];
    var row = [];
    var field = "";
    var quoted = false;
    text = String(text || "").replace(/^\uFEFF/, "");
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else quoted = false;
        } else field += c;
      } else if (c === '"') {
        quoted = true;
      } else if (c === "," || c === "\t") {
        row.push(field); field = "";
      } else if (c === "\n") {
        row.push(field); field = "";
        if (row.some(function (v) { return String(v).trim() !== ""; })) rows.push(row);
        row = [];
      } else if (c !== "\r") {
        field += c;
      }
    }
    row.push(field);
    if (row.some(function (v) { return String(v).trim() !== ""; })) rows.push(row);
    if (!rows.length) return { headers: [], rows: [] };

    var headers = rows[0].map(function (h) { return String(h).trim().toLowerCase().replace(/\s+/g, "_"); });
    var body = rows.slice(1).map(function (cells) {
      var obj = {};
      headers.forEach(function (h, ix) { obj[h] = cells[ix] === undefined ? "" : String(cells[ix]).trim(); });
      return obj;
    });
    return { headers: headers, rows: body };
  }

  function num(v) {
    if (v === null || v === undefined) return 0;
    var n = parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
    return isNaN(n) ? 0 : n;
  }

  function money(n) { return Math.round(n * 100) / 100; }
  function same(a, b) { return Math.abs(money(a) - money(b)) <= TOLERANCE; }
  function key(invoice, sku) { return String(invoice).trim().toUpperCase() + "|" + String(sku).trim().toUpperCase(); }

  function chargeColumns(headers) {
    return headers.filter(function (h) { return h.indexOf("charge") === 0; });
  }

  function chargeTotal(payment, cols) {
    return cols.reduce(function (sum, c) { return sum + num(payment[c]); }, 0);
  }

  /**
   * orders:   {headers, rows} from the order sheet
   * payments: {headers, rows} from the payment report
   * returns { lines, orphans, summary }
   */
  function reconcile(orders, payments) {
    var chargeCols = chargeColumns(payments.headers);

    // Payment rows indexed by invoice + SKU. A duplicate invoice number is
    // resolved by the SKU, not flagged: that is how the two files are meant
    // to line up when one invoice carries more than one piece.
    var byKey = {};
    payments.rows.forEach(function (p) {
      var k = key(p.invoice_no, p.sku);
      if (!byKey[k]) byKey[k] = [];
      byKey[k].push(p);
    });

    var usedPayment = new Set();
    var lines = [];

    orders.rows.forEach(function (o) {
      var k = key(o.invoice_no, o.sku);
      var matches = (byKey[k] || []).filter(function (p) { return !usedPayment.has(p); });
      var isReturn = String(o.type || "").toLowerCase().indexOf("return") > -1;

      if (!matches.length) {
        lines.push({
          invoice_no: o.invoice_no, sku: o.sku, type: o.type,
          status: "unsettled",
          failed: [],
          note: "No line for this invoice and SKU in the payment report"
        });
        return;
      }

      var p = matches[0];
      usedPayment.add(p);

      var charges = money(chargeTotal(p, chargeCols));
      var chargesWithTax = money(charges * (1 + TAX));
      var offer = num(p.total_offer_amount);
      var expected = isReturn
        ? num(o.selling_price)
        : num(o.selling_price) + offer - chargesWithTax;
      var failed = [];

      if (num(o.selling_price) !== 0 && !same(num(o.selling_price), num(p.selling_price))) {
        failed.push("selling price " + money(num(o.selling_price)) + " vs " + money(num(p.selling_price)));
      }
      if (!same(num(o.tcs), num(p.tcs))) failed.push("TCS " + num(o.tcs) + " vs " + num(p.tcs));
      if (!same(num(o.tds), num(p.tds))) failed.push("TDS " + num(o.tds) + " vs " + num(p.tds));
      if (!same(expected, num(p.bank_settlement))) {
        failed.push("settlement expected " + money(expected) + ", bank says " + money(num(p.bank_settlement)));
      }

      lines.push({
        invoice_no: o.invoice_no,
        sku: o.sku,
        type: o.type,
        order_id: p.order_id || "",
        status: failed.length ? "fail" : (isReturn ? "return" : "paid"),
        failed: failed,
        charges: charges,
        charges_with_tax: chargesWithTax,
        offer_amount: money(offer),
        offer_minus_share: money(offer - num(p.share)),
        protection_fund_claim: money(num(p.protection_fund)),
        bank_settlement: money(num(p.bank_settlement)),
        expected_settlement: money(expected),
        note: ""
      });
    });

    // Payments that are real money but have no order line at all. These are the
    // ones worth chasing: either the order sheet is missing a month, or the
    // money arrived for something the seller cannot see.
    var orphans = payments.rows.filter(function (p) {
      return !usedPayment.has(p);
    }).map(function (p) {
      return {
        invoice_no: p.invoice_no,
        sku: p.sku,
        order_id: p.order_id || "",
        bank_settlement: money(num(p.bank_settlement)),
        note: "Paid, but no matching line in the order sheet"
      };
    });

    var summary = {
      order_lines: orders.rows.length,
      payment_rows: payments.rows.length,
      paid: lines.filter(function (l) { return l.status === "paid"; }).length,
      returns: lines.filter(function (l) { return l.status === "return"; }).length,
      failed: lines.filter(function (l) { return l.status === "fail"; }).length,
      unsettled: lines.filter(function (l) { return l.status === "unsettled"; }).length,
      orphan_rows: orphans.length,
      failed_checks: lines.reduce(function (n, l) { return n + l.failed.length; }, 0)
    };

    return { lines: lines, orphans: orphans, summary: summary, charge_columns: chargeCols };
  }

  var api = { parseCSV: parseCSV, reconcile: reconcile, TAX: TAX };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Reconcile = api;
})(typeof window !== "undefined" ? window : this);
