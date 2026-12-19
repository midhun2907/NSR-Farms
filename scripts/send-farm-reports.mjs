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

function buildReportPdf({ cadence, key, start, end, wages, wageTotals, sales, salesTotal, expenses, expenseTotal }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: "A4" });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(18).text("NSR Farms — Financial Report", { underline: false });
    doc.moveDown(0.3);
    doc.fontSize(11).fillColor("#444444");
    doc.text(`Cadence: ${cadence.replace("_", "-")}   |   Period: ${start} to ${end}   |   Key: ${key}`);
    doc.moveDown(1);

    doc.fillColor("#000000").fontSize(13).text("Summary");
    doc.moveDown(0.4);
    doc.fontSize(11);
    doc.text(`Wages: Men ${wageTotals.men.toLocaleString("en-IN")} | Women ${wageTotals.women.toLocaleString("en-IN")} | Total ${fmtINR(wageTotals.amount)}`);
    doc.text(`Cocoa Sales: ${sales.length} entries | Total ${fmtINR(salesTotal)}`);
    doc.text(`Expenses: ${expenses.length} entries | Total ${fmtINR(expenseTotal)}`);
    doc.text(`Net (Sales - Wages - Expenses): ${fmtINR(salesTotal - wageTotals.amount - expenseTotal)}`);

    const addSection = (title, rows, formatter) => {
      doc.moveDown(1);
      doc.fontSize(12).fillColor("#000000").text(`${title} (${rows.length})`);
      doc.moveDown(0.3);
      doc.fontSize(9.5).fillColor("#222222");
      if (!rows.length) {
        doc.text("No entries in this period.");
        return;
      }
      for (const r of rows.slice(0, 60)) {
        doc.text(formatter(r));
      }
      if (rows.length > 60) {
        doc.text(`...and ${rows.length - 60} more entries.`);
      }
    };

    addSection("Wages", wages, (r) =>
      `${r.date ?? ""} — M:${r.men_count ?? 0} W:${r.women_count ?? 0} — ${fmtINR(r.total_amount ?? 0)}`
    );
    addSection("Cocoa Sales", sales, (r) =>
      `${r.date ?? ""} — ${r.buyer_name ?? r.notes ?? "Sale"} — ${fmtINR(r.total_amount ?? r.amount ?? 0)}`
    );
    addSection("Expenses", expenses, (r) =>
      `${r.date ?? ""} — ${r.category ?? r.title ?? "Expense"} — ${fmtINR(r.amount ?? 0)}`
    );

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

    const salesTotal = sales.reduce(
      (s, r) => s + Number(r.total_amount ?? r.amount ?? 0),
      0
    );
    const expenseTotal = expenses.reduce(
      (s, r) => s + Number(r.amount ?? 0),
      0
    );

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
