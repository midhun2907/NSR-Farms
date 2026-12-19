import PDFDocument from "pdfkit";

const {
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  RESEND_API_KEY,
  REPORT_FROM_EMAIL,
  REPORT_TO_EMAIL,
  FORCE_CADENCE = "",
  DRY_RUN = "false",
} = process.env;

const headers = {
  apikey: SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
  "Content-Type": "application/json",
};

const isoDate = (d) => d.toISOString().slice(0, 10);
const fmtINR = (n) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(n || 0));

function getIstParts(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return {
    y: ist.getUTCFullYear(),
    m: ist.getUTCMonth() + 1,
    d: ist.getUTCDate(),
    dow: ist.getUTCDay(),
  };
}

function getWindows(forceCadence, now = new Date()) {
  const { y, m, d, dow } = getIstParts(now);
  const all = [];

  const wkEnd = new Date(Date.UTC(y, m - 1, d - ((dow + 6) % 7) - 1));
  const wkStart = new Date(Date.UTC(y, m - 1, new Date(wkEnd).getUTCDate() - 6));
  all.push({
    cadence: "weekly",
    key: `${isoDate(wkStart)}_${isoDate(wkEnd)}`,
    start: isoDate(wkStart),
    end: isoDate(wkEnd),
    due: dow === 1,
  });

  const biStart = d >= 16 ? new Date(Date.UTC(y, m - 1, 1)) : new Date(Date.UTC(y, m - 2, 16));
  const biEnd = d >= 16 ? new Date(Date.UTC(y, m - 1, 15)) : new Date(Date.UTC(y, m - 1, 0));
  all.push({
    cadence: "bi_monthly",
    key: `${isoDate(biStart)}_${isoDate(biEnd)}`,
    start: isoDate(biStart),
    end: isoDate(biEnd),
    due: d === 1 || d === 16,
  });

  const moStart = new Date(Date.UTC(y, m - 2, 1));
  const moEnd = new Date(Date.UTC(y, m - 1, 0));
  all.push({
    cadence: "monthly",
    key: isoDate(moStart).slice(0, 7),
    start: isoDate(moStart),
    end: isoDate(moEnd),
    due: d === 1,
  });

  const qStart = new Date(Date.UTC(y, m - 4, 1));
  const qEnd = new Date(Date.UTC(y, m - 1, 0));
  all.push({
    cadence: "quarterly",
    key: `Q_${isoDate(qStart)}_${isoDate(qEnd)}`,
    start: isoDate(qStart),
    end: isoDate(qEnd),
    due: d === 1 && [3, 6, 9, 12].includes(m),
  });

  const hStart = new Date(Date.UTC(y, m - 7, 1));
  const hEnd = new Date(Date.UTC(y, m - 1, 0));
  all.push({
    cadence: "half_yearly",
    key: `H_${isoDate(hStart)}_${isoDate(hEnd)}`,
    start: isoDate(hStart),
    end: isoDate(hEnd),
    due: d === 1 && (m === 6 || m === 12),
  });

  const fyStartYear = m >= 6 ? y - 1 : y - 2;
  all.push({
    cadence: "annual",
    key: `FY_${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`,
    start: `${fyStartYear}-06-01`,
    end: `${fyStartYear + 1}-05-31`,
    due: d === 1 && m === 6,
  });

  if (forceCadence === "all") return all;
  if (forceCadence) return all.filter((w) => w.cadence === forceCadence);
  return all.filter((w) => w.due);
}

async function fetchRange(table, start, end) {
  const url = `${SUPABASE_URL}/rest/v1/${table}?select=*&date=gte.${start}&date=lte.${end}`;
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`${table} query failed: ${res.status} ${await res.text()}`);
  }
  return res.json();
}

async function alreadySent(cadence, key) {
  const url = `${SUPABASE_URL}/rest/v1/report_deliveries?cadence=eq.${cadence}&period_key=eq.${encodeURIComponent(key)}&recipient_email=eq.${encodeURIComponent(REPORT_TO_EMAIL)}&select=id`;
  const res = await fetch(url, { headers });
  const rows = await res.json();
  return Array.isArray(rows) && rows.length > 0;
}

async function recordSent(cadence, key) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/report_deliveries`, {
    method: "POST",
    headers: { ...headers, Prefer: "return=minimal" },
    body: JSON.stringify([
      { cadence, period_key: key, recipient_email: REPORT_TO_EMAIL },
    ]),
  });
  if (!res.ok) {
    throw new Error(`report_deliveries insert failed: ${res.status} ${await res.text()}`);
  }
}
function formatRs(value) {
  const num = Number(value ?? 0);
  return `Rs. ${num.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function formatDateShort(isoDate) {
  if (!isoDate) return "-";
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(isoDate);
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function buildReportPdf({ cadence, key, start, end, wages, wageTotals, sales, salesTotal, expenses, expenseTotal }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageWidth = doc.page.width - 72;
    const left = 36;
    const safeWages = Array.isArray(wages) ? wages : [];
    const safeSales = Array.isArray(sales) ? sales : [];
    const safeExpenses = Array.isArray(expenses) ? expenses : [];
    const wageAmt = Number(wageTotals?.amount ?? 0);
    const net = Number(salesTotal ?? 0) - wageAmt - Number(expenseTotal ?? 0);
    const totalSalesQty = safeSales.reduce((acc, s) => acc + Number(s.qty_kg ?? 0), 0);

    // Header banner
    doc.save();
    doc.roundedRect(left, 32, pageWidth, 68, 8).fill("#0f4c2a");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(17)
      .text(`NSR Farms — ${cadence.replace("_", "-").toUpperCase()} Report`, left + 18, 46);
    doc.fillColor("#c8e6d5").font("Helvetica").fontSize(10)
      .text(`Period: ${start} to ${end}  |  Key: ${key}`, left + 18, 72);
    doc.restore();

    // KPI strip
    let y = 114;
    doc.save();
    doc.roundedRect(left, y, pageWidth, 34, 16).fillAndStroke("#eafaf1", "#b7ebc6");
    doc.fillColor("#0f5132").font("Helvetica-Bold").fontSize(10.5)
      .text(
        `Cocoa Qty: ${totalSalesQty.toLocaleString("en-IN")} Kgs  |  Sales: ${formatRs(salesTotal)}  |  Net: ${formatRs(net)}`,
        left + 14,
        y + 11
      );
    doc.restore();

    // Summary cards
    y += 48;
    const gap = 8;
    const cardW = (pageWidth - gap * 3) / 4;
    const cards = [
      { label: "WAGES", value: formatRs(wageAmt), sub: `M:${wageTotals?.men ?? 0} W:${wageTotals?.women ?? 0}` },
      { label: "COCOA SALES", value: formatRs(salesTotal), sub: `${safeSales.length} entries` },
      { label: "EXPENSES", value: formatRs(expenseTotal), sub: `${safeExpenses.length} entries` },
      { label: "NET BALANCE", value: formatRs(net), sub: net >= 0 ? "Surplus" : "Deficit" },
    ];

    cards.forEach((c, i) => {
      const x = left + i * (cardW + gap);
      doc.save();
      doc.roundedRect(x, y, cardW, 56, 6).fillAndStroke("#f8fafc", "#dce3ea");
      doc.fillColor("#64748b").font("Helvetica-Bold").fontSize(8).text(c.label, x + 10, y + 8);
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text(c.value, x + 10, y + 21);
      doc.fillColor("#475569").font("Helvetica").fontSize(8.5).text(c.sub, x + 10, y + 39);
      doc.restore();
    });

    y += 74;

    const ensureSpace = (needed = 40) => {
      if (y + needed > doc.page.height - 48) {
        doc.addPage();
        y = 44;
      }
    };

    const drawTableHeader = (cols) => {
      ensureSpace(28);
      doc.save();
      doc.roundedRect(left, y, pageWidth, 24, 4).fill("#eef2f6");
      doc.fillColor("#1e293b").font("Helvetica-Bold").fontSize(9.5);
      cols.forEach((col) => {
        doc.text(col.label, col.x, y + 7, { width: col.w, align: col.align || "left" });
      });
      doc.restore();
      y += 26;
    };

    // Cocoa Sales table
    doc.fillColor("#0f4c2a").font("Helvetica-Bold").fontSize(13)
      .text(`Cocoa Sales Ledger (${safeSales.length})`, left, y);
    y += 20;

    const saleCols = [
      { label: "Date", x: left + 8, w: 88, align: "left" },
      { label: "Seller", x: left + 100, w: 115, align: "left" },
      { label: "Qty (Kgs)", x: left + 220, w: 82, align: "right" },
      { label: "Rate/Kg", x: left + 310, w: 85, align: "right" },
      { label: "Total", x: left + 402, w: 112, align: "right" },
    ];
    drawTableHeader(saleCols);

    if (!safeSales.length) {
      doc.fillColor("#64748b").font("Helvetica").fontSize(10)
        .text("No cocoa sales in this period.", left + 8, y + 6);
      y += 28;
    } else {
      safeSales.slice(0, 60).forEach((s, idx) => {
        ensureSpace(24);
        const qty = Number(s.qty_kg ?? 0);
        const rate = Number(s.rate_per_kg ?? 0);
        const total = Number(s.amount_received ?? s.total_amount ?? s.amount ?? qty * rate);

        if (idx % 2 === 1) {
          doc.save().rect(left, y, pageWidth, 22).fill("#f9fbfc").restore();
        }
        doc.fillColor("#0f172a").font("Helvetica").fontSize(9.5);
        doc.text(formatDateShort(s.date), saleCols[0].x, y + 6, { width: saleCols[0].w });
        doc.text(s.seller || "-", saleCols[1].x, y + 6, { width: saleCols[1].w });
        doc.text(`${qty.toLocaleString("en-IN")} Kgs`, saleCols[2].x, y + 6, { width: saleCols[2].w, align: "right" });
        doc.text(formatRs(rate), saleCols[3].x, y + 6, { width: saleCols[3].w, align: "right" });
        doc.font("Helvetica-Bold").text(formatRs(total), saleCols[4].x, y + 6, { width: saleCols[4].w, align: "right" });

        doc.moveTo(left, y + 22).lineTo(left + pageWidth, y + 22).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
        y += 23;
      });
      if (safeSales.length > 60) {
        doc.fillColor("#64748b").font("Helvetica").fontSize(9)
          .text(`...and ${safeSales.length - 60} more entries.`, left + 8, y + 4);
        y += 20;
      }
      y += 14;
    }

    // Wages table
    ensureSpace(60);
    doc.fillColor("#0f4c2a").font("Helvetica-Bold").fontSize(13)
      .text(`Daily Wages (${safeWages.length})`, left, y);
    y += 20;

    const wageCols = [
      { label: "Date", x: left + 8, w: 110, align: "left" },
      { label: "Men", x: left + 130, w: 70, align: "right" },
      { label: "Women", x: left + 215, w: 75, align: "right" },
      { label: "Amount", x: left + 380, w: 134, align: "right" },
    ];
    drawTableHeader(wageCols);

    if (!safeWages.length) {
      doc.fillColor("#64748b").font("Helvetica").fontSize(10)
        .text("No wage entries in this period.", left + 8, y + 6);
      y += 28;
    } else {
      safeWages.slice(0, 60).forEach((wRow, idx) => {
        ensureSpace(24);
        const men = Number(wRow.men_count ?? wRow.menCount ?? wRow.men ?? 0);
        const women = Number(wRow.women_count ?? wRow.womenCount ?? wRow.women ?? 0);
        const menRate = Number(wRow.men_rate ?? wRow.menRate ?? 0);
        const womenRate = Number(wRow.women_rate ?? wRow.womenRate ?? 0);
        const amt = Number(wRow.total_amount ?? wRow.amount ?? men * menRate + women * womenRate);

        if (idx % 2 === 1) {
          doc.save().rect(left, y, pageWidth, 22).fill("#f9fbfc").restore();
        }
        doc.fillColor("#0f172a").font("Helvetica").fontSize(9.5);
        doc.text(formatDateShort(wRow.date), wageCols[0].x, y + 6, { width: wageCols[0].w });
        doc.text(String(men), wageCols[1].x, y + 6, { width: wageCols[1].w, align: "right" });
        doc.text(String(women), wageCols[2].x, y + 6, { width: wageCols[2].w, align: "right" });
        doc.font("Helvetica-Bold").text(formatRs(amt), wageCols[3].x, y + 6, { width: wageCols[3].w, align: "right" });

        doc.moveTo(left, y + 22).lineTo(left + pageWidth, y + 22).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
        y += 23;
      });
      if (safeWages.length > 60) {
        doc.fillColor("#64748b").font("Helvetica").fontSize(9)
          .text(`...and ${safeWages.length - 60} more entries.`, left + 8, y + 4);
        y += 20;
      }
      y += 14;
    }

    // Expenses section
    ensureSpace(50);
    doc.fillColor("#0f4c2a").font("Helvetica-Bold").fontSize(13)
      .text(`Expenses (${safeExpenses.length})`, left, y);
    y += 20;

    if (!safeExpenses.length) {
      doc.fillColor("#64748b").font("Helvetica").fontSize(10)
        .text("No entries in this period.", left + 8, y + 4);
    } else {
      safeExpenses.slice(0, 60).forEach((e) => {
        ensureSpace(20);
        const amt = Number(e.amount ?? e.total_amount ?? 0);
        doc.fillColor("#0f172a").font("Helvetica").fontSize(9.5)
          .text(`${formatDateShort(e.date)}  |  ${e.category || e.title || "Expense"}  —  ${formatRs(amt)}`, left + 8, y + 4);
        y += 19;
      });
    }

    doc.end();
  });
}
async function main() {
  const windows = getWindows(FORCE_CADENCE);
  if (!windows.length) {
    console.log("No reports due today.");
    return;
  }

  for (const w of windows) {
    if (!FORCE_CADENCE && (await alreadySent(w.cadence, w.key))) {
      console.log(`Skipping already sent: ${w.cadence} ${w.key}`);
      continue;
    }

    const [wages, sales, expenses] = await Promise.all([
      fetchRange("wages", w.start, w.end),
      fetchRange("cocoa_sales", w.start, w.end),
      fetchRange("expenses", w.start, w.end),
    ]);

    const wageTotals = wages.reduce(
      (acc, r) => {
        const men = Number(r.men_count ?? r.menCount ?? 0);
        const women = Number(r.women_count ?? r.womenCount ?? 0);
        const menRate = Number(r.men_rate ?? r.menRate ?? 0);
        const womenRate = Number(r.women_rate ?? r.womenRate ?? 0);
        acc.men += men;
        acc.women += women;
        acc.amount += Number(r.total_amount ?? men * menRate + women * womenRate);
        return acc;
      },
      { men: 0, women: 0, amount: 0 }
    );

    const salesTotal = sales.reduce((sum, r) => {
  const qty = Number(r.qty_kg ?? 0);
  const rate = Number(r.rate_per_kg ?? 0);
  const amt = Number(r.amount_received ?? r.total_amount ?? r.amount ?? qty * rate);
  return sum + amt;
}, 0);
  const expenseTotal = expenses.reduce(
  (sum, r) => sum + Number(r.amount ?? r.total_amount ?? 0),
  0);
    const subject = `NSR Farms ${w.cadence.replace("_", "-")} report (${w.start} to ${w.end})`;
    const html = `
      <h3>NSR Farms Report — ${w.cadence.replace("_", "-")}</h3>
      <p><b>Period:</b> ${w.start} to ${w.end}</p>
      <table border="1" cellpadding="6" cellspacing="0">
        <tr><th>Module</th><th>Details</th><th>Total</th></tr>
        <tr><td>Wages</td><td>Men: ${wageTotals.men.toLocaleString("en-IN")} | Women: ${wageTotals.women.toLocaleString("en-IN")}</td><td>${fmtINR(wageTotals.amount)}</td></tr>
        <tr><td>Cocoa Sales</td><td>${sales.length} entries</td><td>${fmtINR(salesTotal)}</td></tr>
        <tr><td>Expenses</td><td>${expenses.length} entries</td><td>${fmtINR(expenseTotal)}</td></tr>
      </table>
      <p>PDF report attached.</p>
    `;

    const pdfBuffer = await buildReportPdf({
      cadence: w.cadence,
      key: w.key,
      start: w.start,
      end: w.end,
      wages,
      wageTotals,
      sales,
      salesTotal,
      expenses,
      expenseTotal,
    });

    if (DRY_RUN === "true") {
      console.log("DRY RUN:", subject, {
        wageTotals,
        salesTotal,
        expenseTotal,
        pdfBytes: pdfBuffer.length,
      });
      continue;
    }

    const attachments = [
      {
        filename: `NSR_Farms_${w.cadence}_${w.key}.pdf`,
        content: pdfBuffer.toString("base64"),
      },
    ];

    const mailRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: REPORT_FROM_EMAIL,
        to: [REPORT_TO_EMAIL],
        subject,
        html,
        attachments,
      }),
    });

    if (!mailRes.ok) {
      throw new Error(
        `Email failed (${w.cadence}): ${mailRes.status} ${await mailRes.text()}`
      );
    }

    await recordSent(w.cadence, w.key);
    console.log(`Sent ${w.cadence} ${w.key} with PDF`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
