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
    dow: ist.getUTCDay(), // 1 = Mon
  };
}

function getWindows(forceCadence, now = new Date()) {
  const { y, m, d, dow } = getIstParts(now);
  const all = [];

  // Weekly: previous Mon–Sun (runs Monday)
  const wkEnd = new Date(Date.UTC(y, m - 1, d - ((dow + 6) % 7) - 1));
  const wkStart = new Date(Date.UTC(y, m - 1, new Date(wkEnd).getUTCDate() - 6));
  all.push({
    cadence: "weekly",
    key: `${isoDate(wkStart)}_${isoDate(wkEnd)}`,
    start: isoDate(wkStart),
    end: isoDate(wkEnd),
    due: dow === 1,
  });

  // Bi-monthly: 1st (prev 16–end) and 16th (1–15)
  const biStart = d >= 16 ? new Date(Date.UTC(y, m - 1, 1)) : new Date(Date.UTC(y, m - 2, 16));
  const biEnd = d >= 16 ? new Date(Date.UTC(y, m - 1, 15)) : new Date(Date.UTC(y, m - 1, 0));
  all.push({
    cadence: "bi_monthly",
    key: `${isoDate(biStart)}_${isoDate(biEnd)}`,
    start: isoDate(biStart),
    end: isoDate(biEnd),
    due: d === 1 || d === 16,
  });

  // Monthly: previous calendar month (runs 1st)
  const moStart = new Date(Date.UTC(y, m - 2, 1));
  const moEnd = new Date(Date.UTC(y, m - 1, 0));
  all.push({
    cadence: "monthly",
    key: isoDate(moStart).slice(0, 7),
    start: isoDate(moStart),
    end: isoDate(moEnd),
    due: d === 1,
  });

  // Quarterly (June–May FY): Jun, Sep, Dec, Mar on 1st
  const qStart = new Date(Date.UTC(y, m - 4, 1));
  const qEnd = new Date(Date.UTC(y, m - 1, 0));
  all.push({
    cadence: "quarterly",
    key: `Q_${isoDate(qStart)}_${isoDate(qEnd)}`,
    start: isoDate(qStart),
    end: isoDate(qEnd),
    due: d === 1 && [3, 6, 9, 12].includes(m),
  });

  // Half-yearly (June–May FY): Jun, Dec on 1st
  const hStart = new Date(Date.UTC(y, m - 7, 1));
  const hEnd = new Date(Date.UTC(y, m - 1, 0));
  all.push({
    cadence: "half_yearly",
    key: `H_${isoDate(hStart)}_${isoDate(hEnd)}`,
    start: isoDate(hStart),
    end: isoDate(hEnd),
    due: d === 1 && (m === 6 || m === 12),
  });

  // Annual (June–May FY): Jun 1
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

function toCsv(rows) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [
    cols.map(esc).join(","),
    ...rows.map((r) => cols.map((c) => esc(r[c])).join(",")),
  ].join("\n");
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
    `;

    if (DRY_RUN === "true") {
      console.log("DRY RUN:", subject, { wageTotals, salesTotal, expenseTotal });
      continue;
    }

    const attachments = [
      {
        filename: `wages_${w.key}.csv`,
        content: Buffer.from(toCsv(wages)).toString("base64"),
      },
      {
        filename: `cocoa_sales_${w.key}.csv`,
        content: Buffer.from(toCsv(sales)).toString("base64"),
      },
      {
        filename: `expenses_${w.key}.csv`,
        content: Buffer.from(toCsv(expenses)).toString("base64"),
      },
    ].filter((a) => a.content.length > 0);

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
    console.log(`Sent ${w.cadence} ${w.key}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
