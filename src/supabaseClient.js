import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase =
  supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey) : null;

// Data Mappers (CamelCase <-> SnakeCase)
export const mapWageToDb = (w) => ({
  id: w.id,
  date: w.date,
  men_field: w.menField || '',
  men_count: Number(w.menCount || 0),
  men_desc: w.menDesc || '',
  men_category: w.menCategory || '',
  men_rate: Number(w.menRate || 0),
  women_field: w.womenField || '',
  women_count: Number(w.womenCount || 0),
  women_desc: w.womenDesc || '',
  women_category: w.womenCategory || '',
  women_rate: Number(w.womenRate || 0),
  status: w.status || 'Pending',
});

export const mapWageFromDb = (r) => ({
  id: r.id,
  date: r.date,
  menField: r.men_field || '',
  menCount: Number(r.men_count || 0),
  menDesc: r.men_desc || '',
  menCategory: r.men_category || '',
  menRate: Number(r.men_rate || 0),
  womenField: r.women_field || '',
  womenCount: Number(r.women_count || 0),
  womenDesc: r.women_desc || '',
  womenCategory: r.women_category || '',
  womenRate: Number(r.women_rate || 0),
  status: r.status || 'Pending',
});

export const mapCocoaToDb = (c) => ({
  id: c.id,
  date: c.date,
  qty_kg: Number(c.qtyKg || 0),
  rate_per_kg: Number(c.ratePerKg || 0),
  seller: c.seller,
  notes: c.notes || '',
  image_url: c.image || '',
});

export const mapCocoaFromDb = (r) => ({
  id: r.id,
  date: r.date,
  qtyKg: Number(r.qty_kg || 0),
  ratePerKg: Number(r.rate_per_kg || 0),
  seller: r.seller,
  notes: r.notes || '',
  image: r.image_url || '',
});

export const mapExpenseToDb = (e) => ({
  id: e.id,
  folder: e.folder,
  date: e.date,
  field: e.field || '',
  category: e.category,
  description: e.description || '',
  amount: Number(e.amount || 0),
  image_url: e.image || '',
});

export const mapExpenseFromDb = (r) => ({
  id: r.id,
  folder: r.folder,
  date: r.date,
  field: r.field || '',
  category: r.category,
  description: r.description || '',
  amount: Number(r.amount || 0),
  image: r.image_url || '',
});

export const mapEmployeeToDb = (emp) => ({
  id: emp.id,
  name: emp.name,
  phone: emp.phone,
  same_whatsapp: Boolean(emp.sameWhatsapp),
  whatsapp_phone: emp.whatsappPhone || emp.phone,
  doj: emp.doj,
  yearly_salary: Number(emp.yearlySalary || 0),
  role: emp.role || '',
  salary_logs: emp.salaryLogs || [],
  absence_logs: emp.absenceLogs || [],
});

export const mapEmployeeFromDb = (r) => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  sameWhatsapp: r.same_whatsapp !== false,
  whatsappPhone: r.whatsapp_phone || r.phone,
  doj: r.doj,
  yearlySalary: Number(r.yearly_salary || 0),
  role: r.role || '',
  salaryLogs: Array.isArray(r.salary_logs) ? r.salary_logs : [],
  absenceLogs: Array.isArray(r.absence_logs) ? r.absence_logs : [],
});

export const mapContractToDb = (c) => ({
  id: c.id,
  title: c.title,
  field: c.field || '',
  village: c.village || '',
  asset_count: c.assetCount || '',
  owner_name: c.ownerName || '',
  lessee_name: c.lesseeName,
  lessee_village: c.lesseeVillage || '',
  lessee_phone: c.lesseePhone || '',
  signed_date: c.signedDate || null,
  start_date: c.startDate || null,
  end_date: c.endDate || null,
  harvest_cutoff_date: c.harvestCutoffDate || null,
  terms_notes: c.termsNotes || '',
  installments: c.installments || [],
  front_image: c.frontImage || '',
  back_image: c.backImage || '',
});

export const mapContractFromDb = (r) => ({
  id: r.id,
  title: r.title,
  field: r.field || '',
  village: r.village || '',
  assetCount: r.asset_count || '',
  ownerName: r.owner_name || '',
  lesseeName: r.lessee_name,
  lesseeVillage: r.lessee_village || '',
  lesseePhone: r.lessee_phone || '',
  signedDate: r.signed_date || '',
  startDate: r.start_date || '',
  endDate: r.end_date || '',
  harvestCutoffDate: r.harvest_cutoff_date || '',
  termsNotes: r.terms_notes || '',
  installments: Array.isArray(r.installments) ? r.installments : [],
  frontImage: r.front_image || '',
  backImage: r.back_image || '',
});
