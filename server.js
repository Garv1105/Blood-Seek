/* ================================================================
   PULSE  —  server.js  (MongoDB Edition)
   Platform for Urgent Life-Saving Emergency donations
   © 2025 PULSE. All rights reserved.

   HOW TO RUN:
     1. npm install mongoose
     2. Make sure MongoDB is running (mongod)
     3. node server.js  (requires Node 18+ for native fetch)
     4. Open pulse.html

   OPTIONAL EMAIL:
     Set env vars: GMAIL_USER, GMAIL_PASS

   ADMIN LOGIN: admin / bloodlink2025
================================================================ */
require('dotenv').config();
'use strict';

/* ── Node 18+ native fetch guard ── */
if (typeof fetch === 'undefined') {
  try {
    globalThis.fetch = require('node-fetch');
  } catch {
    console.warn('⚠️  node-fetch not installed and Node < 18 detected.');
    console.warn('   Face verification will return "unclear" for all checks.');
    console.warn('   Fix: npm install node-fetch  OR  upgrade to Node 18+');
    globalThis.fetch = async () => ({ json: async () => ({ content: [] }) });
  }
}

const express        = require('express');
const cors           = require('cors');
const { v4: uuid }   = require('uuid');
const fs             = require('fs');
const path           = require('path');
const multer         = require('multer');
const nodemailer     = require('nodemailer');
const crypto         = require('crypto');
const mongoose       = require('mongoose');

const app  = express();
const PORT = process.env.PORT || 5000;

const ADMIN_USER        = process.env.ADMIN_USER        || 'admin';
const ADMIN_PASSWORD    = process.env.ADMIN_PASSWORD    || 'bloodlink2025';
const ADMIN_SECRET      = process.env.ADMIN_SECRET      || 'bl-secret-2025';
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const MONGO_URI         = process.env.MONGO_URI         || 'mongodb://localhost:27017/bloodlink';

/* ── Middleware ── */
/* NOTE: CORS origin is '*' for development. In production, restrict to your domain:
   cors({ origin: 'https://your-domain.com', ... })  */
app.use(cors({ origin: process.env.CORS_ORIGIN || '*', methods: ['GET','POST','PUT','PATCH','DELETE'] }));
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));
app.use((req, _, next) => { console.log(`[${new Date().toISOString().slice(11,19)}] ${req.method} ${req.path}`); next(); });

/* ══════════════════════════════════════════════
   MONGOOSE SCHEMAS
══════════════════════════════════════════════ */

const donorSchema = new mongoose.Schema({
  _id:          { type: String },
  name:         { type: String, required: true },
  bloodGroup:   { type: String, required: true },
  gender:       { type: String, required: true },
  age:          { type: Number, required: true },
  phone:        { type: String, required: true, unique: true },
  email:        { type: String, required: true },
  lat:          { type: Number, required: true },
  lng:          { type: Number, required: true },
  address:      { type: String, required: true },
  city:         { type: String, default: '' },
  state:        { type: String, default: '' },
  available:    { type: Boolean, default: true },
  phoneVerified:{ type: Boolean, default: false },
  faceVerified: { type: String, default: 'unclear' }, // match | no-match | unclear
  lastDonated:  { type: String, default: null },
  cooldownUntil:{ type: String, default: null },
  responseRate: { type: Number, default: 100 },
  totalResponses:{ type: Number, default: 0 },
  totalDonations:{ type: Number, default: 0 },
  reportCount:  { type: Number, default: 0 },
  flagged:      { type: Boolean, default: false },
  proofFile:    {
    filename:     String,
    originalname: String,
    size:         Number,
    mimetype:     String,
  },
  photoFile:    { type: String, default: null },
  trustScore:   { genuine: { type: Number, default: 0 }, suspicious: { type: Number, default: 0 } },
  requestFlagCount: { type: Number, default: 0 },
  registeredAt: { type: Date, default: Date.now },
  updatedAt:    { type: Date, default: Date.now },
}, { _id: false });

const userSchema = new mongoose.Schema({
  _id:          { type: String },
  phone:        { type: String, default: '' },
  name:         { type: String, required: true },
  age:          { type: Number },
  city:         { type: String },
  email:        { type: String, required: true, unique: true },
  idProofFile:  { type: String, default: null },
  type:         { type: String, default: 'user' },
  trustScore:   { genuine: { type: Number, default: 0 }, suspicious: { type: Number, default: 0 } },
  requestFlagCount: { type: Number, default: 0 },
  registeredAt: { type: Date, default: Date.now },
}, { _id: false });

const bloodRequestSchema = new mongoose.Schema({
  _id:           { type: String },
  patientName:   { type: String, required: true },
  bloodGroup:    { type: String, required: true },
  hospital:      { type: String, required: true },
  contactPhone:  { type: String, required: true },
  unitsNeeded:   { type: Number, default: 1 },
  urgency:       { type: String, default: 'urgent' },
  message:       { type: String, default: '' },
  lat:           { type: Number },
  lng:           { type: Number },
  city:          { type: String },
  fulfilled:     { type: Boolean, default: false },
  fulfilledAt:   { type: String, default: null },
  fulfilledBy:   { type: String, default: null },
  flagged:       { type: Boolean, default: false },
  flaggedAt:     { type: String, default: null },
  flagReason:    { type: String, default: null },
  expiredAt:     { type: String, default: null },
  expiredReason: { type: String, default: null },
  reportCount:   { type: Number, default: 0 },
  requestReports:{ type: Array, default: [] },
  responses:     { type: Array, default: [] },
  donorConfirmations: { type: Array, default: [] },
  postedById:    { type: String },
  postedByName:  { type: String },
  postedByPhone: { type: String },
  posterTrustScore: { type: Number, default: null },
  postedAt:      { type: Date, default: Date.now },
  expiresAt:     { type: Date },
}, { _id: false });

const sessionSchema = new mongoose.Schema({
  token:     { type: String, required: true, unique: true },
  donorId:   { type: String, default: null },
  userId:    { type: String, default: null },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 30 }, // 30-day TTL
});

const adminSessionSchema = new mongoose.Schema({
  token:     { type: String, required: true, unique: true },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 8 }, // 8-hour TTL
});

const otpSchema = new mongoose.Schema({
  phone:     { type: String, required: true },
  otp:       { type: String, required: true },
  purpose:   { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: 300 }, // 5-minute TTL
});

const reportSchema = new mongoose.Schema({
  _id:        { type: String },
  donorId:    { type: String, required: true },
  reason:     { type: String, required: true },
  reportedBy: { type: String, default: 'anonymous' },
  createdAt:  { type: Date, default: Date.now },
}, { _id: false });

const savedAlertSchema = new mongoose.Schema({
  _id:        { type: String },
  phone:      { type: String, required: true },
  bloodGroup: { type: String, required: true },
  city:       { type: String, default: 'Any' },
  createdAt:  { type: Date, default: Date.now },
}, { _id: false });

const draftSchema = new mongoose.Schema({
  phone:   { type: String, required: true, unique: true },
  name:    String, bg: String, gender: String,
  age:     String, email: String, address: String,
  savedAt: { type: Date, default: Date.now },
});

const searchHistorySchema = new mongoose.Schema({
  _id:        { type: String },
  bloodGroup: String,
  compatible: Boolean,
  city:       String,
  userLat:    Number,
  userLng:    Number,
  resultsCount: Number,
  topResult:  mongoose.Schema.Types.Mixed,
  timestamp:  { type: Date, default: Date.now },
}, { _id: false });

const donorHistorySchema = new mongoose.Schema({
  donorId:  String,
  action:   String,
  snapshot: mongoose.Schema.Types.Mixed,
  timestamp:{ type: Date, default: Date.now },
});

const statsSchema = new mongoose.Schema({
  key:               { type: String, default: 'global', unique: true },
  totalRegistrations:{ type: Number, default: 0 },
  totalSearches:     { type: Number, default: 0 },
  totalRequests:     { type: Number, default: 0 },
  livesImpacted:     { type: Number, default: 0 },
});

const stateCounterSchema = new mongoose.Schema({
  state: { type: String, unique: true },
  count: { type: Number, default: 0 },
});

const hospitalSchema = new mongoose.Schema({
  _id:     { type: String },
  name:    String, address: String, phone: String,
  lat:     Number, lng: Number,
  type:    String, city: String, state: String,
}, { _id: false });

const citySchema = new mongoose.Schema({
  _id:   { type: String },
  name:  String, state: String,
  lat:   Number, lng: Number,
}, { _id: false });

/* ── Models ── */
const Donor        = mongoose.model('Donor',        donorSchema);
const User         = mongoose.model('User',         userSchema);
const BloodRequest = mongoose.model('BloodRequest', bloodRequestSchema);
const Session      = mongoose.model('Session',      sessionSchema);
const AdminSession = mongoose.model('AdminSession', adminSessionSchema);
const OTP          = mongoose.model('OTP',          otpSchema);
const Report       = mongoose.model('Report',       reportSchema);
const SavedAlert   = mongoose.model('SavedAlert',   savedAlertSchema);
const Draft        = mongoose.model('Draft',        draftSchema);
const SearchHistory= mongoose.model('SearchHistory',searchHistorySchema);
const DonorHistory = mongoose.model('DonorHistory', donorHistorySchema);
const Stats        = mongoose.model('Stats',        statsSchema);
const StateCounter = mongoose.model('StateCounter', stateCounterSchema);
const Hospital     = mongoose.model('Hospital',     hospitalSchema);
const City         = mongoose.model('City',         citySchema);

/* ══════════════════════════════════════════════
   CONSTANTS & HELPERS
══════════════════════════════════════════════ */

const BG_LIST = ['A+','A-','B+','B-','AB+','AB-','O+','O-'];
const COMPAT  = {
  'O-':  ['O-'],
  'O+':  ['O-','O+'],
  'A-':  ['O-','A-'],
  'A+':  ['O-','O+','A-','A+'],
  'B-':  ['O-','B-'],
  'B+':  ['O-','O+','B-','B+'],
  'AB-': ['O-','A-','B-','AB-'],
  'AB+': ['O-','O+','A-','A+','B-','B+','AB-','AB+'],
};
const AUTO_EXPIRY_HOURS = 6;

const isPhone  = v => /^[6-9]\d{9}$/.test((v||'').replace(/\s+/g,''));
const isBG     = v => BG_LIST.includes(v);
const isGender = v => ['Male','Female','Other'].includes(v);
const isAge    = v => { const n=parseInt(v); return !isNaN(n)&&n>=18&&n<=65; };
const isEmail  = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v||'');

function hav(lat1,lng1,lat2,lng2){
  const R=6371,dL=(lat2-lat1)*Math.PI/180,dG=(lng2-lng1)*Math.PI/180;
  const a=Math.sin(dL/2)**2+Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dG/2)**2;
  return parseFloat((R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a))).toFixed(2));
}

const STATE_CODES = {
  'andhra pradesh':'AP','arunachal pradesh':'AR','assam':'AS','bihar':'BR',
  'chhattisgarh':'CG','goa':'GA','gujarat':'GJ','haryana':'HR',
  'himachal pradesh':'HP','jharkhand':'JH','karnataka':'KA','kerala':'KL',
  'madhya pradesh':'MP','maharashtra':'MH','manipur':'MN','meghalaya':'ML',
  'mizoram':'MZ','nagaland':'NL','odisha':'OD','punjab':'PB','rajasthan':'RJ',
  'sikkim':'SK','tamil nadu':'TN','telangana':'TG','tripura':'TR',
  'uttar pradesh':'UP','uttarakhand':'UK','west bengal':'WB',
  'andaman and nicobar islands':'AN','chandigarh':'CH',
  'dadra and nagar haveli and daman and diu':'DD','delhi':'DL',
  'jammu and kashmir':'JK','ladakh':'LA','lakshadweep':'LD','puducherry':'PY',
};
function getStateCode(stateName) {
  if (!stateName) return 'XX';
  const key = stateName.trim().toLowerCase();
  if (STATE_CODES[key]) return STATE_CODES[key];
  for (const [k,v] of Object.entries(STATE_CODES)) {
    if (key.includes(k) || k.includes(key)) return v;
  }
  return stateName.trim().slice(0,2).toUpperCase() || 'XX';
}

async function generateDonorId(stateCode) {
  const sc = (stateCode||'XX').toUpperCase().slice(0,2);
  const counter = await StateCounter.findOneAndUpdate(
    { state: sc },
    { $inc: { count: 1 } },
    { upsert: true, new: true }
  );
  return `BL-${sc}-${String(counter.count).padStart(3,'0')}`;
}

function rankDonors(donors, uLat, uLng) {
  return donors.map(d => {
    const dist = uLat&&uLng ? hav(uLat,uLng,d.lat,d.lng) : 999;
    const score = Math.min(dist/100,1)*60 + (1-Math.min((d.responseRate||100)/100,1))*20 +
                  (d.cooldownUntil&&new Date(d.cooldownUntil)>new Date()?50:0);
    return { ...d.toObject ? d.toObject() : d, distance: dist, _score: score };
  }).sort((a,b) => a._score - b._score);
}

/* ── Rate Limiter ── */
const rlMap = new Map();
function rateLimit(max=30, winMs=60000) {
  return (req,res,next) => {
    const key = req.ip||'x';
    const now = Date.now();
    const reqs = (rlMap.get(key)||[]).filter(t => now-t < winMs);
    if (reqs.length >= max) return res.status(429).json({success:false,message:'Too many requests. Please slow down.'});
    reqs.push(now); rlMap.set(key,reqs); next();
  };
}
/* Periodic cleanup — prevent rlMap growing forever */
setInterval(() => {
  const now = Date.now();
  for (const [key, reqs] of rlMap.entries()) {
    const fresh = reqs.filter(t => now - t < 60000);
    if (fresh.length === 0) rlMap.delete(key);
    else rlMap.set(key, fresh);
  }
}, 5 * 60 * 1000);

/* ── File Upload ── */
const UPLOAD_DIR = path.join(__dirname,'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR,{recursive:true});
const storage = multer.diskStorage({
  destination: (_,__,cb) => cb(null,UPLOAD_DIR),
  filename:    (_,f,cb)  => cb(null,`${Date.now()}_${uuid().slice(0,8)}${path.extname(f.originalname).toLowerCase()}`),
});
const upload = multer({ storage, limits:{ fileSize: 5*1024*1024 },
  fileFilter: (_,f,cb) => ['.jpg','.jpeg','.png','.pdf'].includes(path.extname(f.originalname).toLowerCase()) ? cb(null,true) : cb(new Error('JPG/PNG/PDF only')) });
app.use('/uploads', express.static(UPLOAD_DIR));

/* ── Email ── */
const EMAIL_USER = process.env.GMAIL_USER || 'your_gmail@gmail.com';
const EMAIL_PASS = process.env.GMAIL_PASS || 'your_app_password';
let mailer = null;
try { mailer = nodemailer.createTransport({ service:'gmail', auth:{ user:EMAIL_USER, pass:EMAIL_PASS } }); } catch {}
const emailOn = () => mailer && EMAIL_USER !== 'your_gmail@gmail.com';

async function sendMail(to, subject, html) {
  if (!emailOn()) { console.log(`📧 [DEMO] → ${to}: ${subject}`); return false; }
  try { await mailer.sendMail({ from:`"BloodLink" <${EMAIL_USER}>`, to, subject, html }); console.log(`📧 Sent → ${to}`); return true; }
  catch(e) { console.warn(`⚠️ Email: ${e.message}`); return false; }
}

/* ── Email Templates ── */
const otpEmail = (otp,purpose,name='') => `<html><body style="margin:0;background:#05050A;font-family:'Segoe UI',sans-serif"><div style="max-width:500px;margin:32px auto;background:#0E0E18;border-radius:18px;overflow:hidden;border:1px solid rgba(220,20,60,0.2)"><div style="background:linear-gradient(135deg,#DC143C,#FF1744);padding:24px;text-align:center"><div style="font-size:1.8rem;font-weight:900;color:#fff;letter-spacing:4px">✚ BLOODLINK</div><div style="font-size:0.68rem;color:rgba(255,255,255,0.8);letter-spacing:2px;margin-top:4px;text-transform:uppercase">${{verify:'Phone Verification',login:'Login OTP',register:'Donor Registration'}[purpose]||'OTP'}</div></div><div style="padding:28px">${name?`<p style="color:#aaa;font-size:0.9rem;margin:0 0 16px">Hello <strong style="color:#fff">${name}</strong>,</p>`:''}<div style="background:#131320;border:2px solid rgba(220,20,60,0.3);border-radius:12px;padding:22px;text-align:center;margin:0 0 20px"><div style="font-size:2.8rem;font-weight:900;letter-spacing:10px;color:#FF1744;font-family:'Courier New',monospace">${otp}</div><div style="font-size:0.7rem;color:#555;margin-top:8px;font-family:monospace">Valid for 5 minutes · Do not share</div></div><p style="color:#555;font-size:0.75rem">If you did not request this, ignore this email.</p></div><div style="padding:12px 28px;border-top:1px solid rgba(255,255,255,0.05);text-align:center;font-size:0.63rem;color:#333">BloodLink v2.0 — Saving Lives</div></div></body></html>`;

const regEmail = d => `<html><body style="margin:0;background:#05050A;font-family:'Segoe UI',sans-serif"><div style="max-width:540px;margin:32px auto;background:#0E0E18;border-radius:18px;overflow:hidden;border:1px solid rgba(220,20,60,0.2)"><div style="background:linear-gradient(135deg,#DC143C,#FF1744);padding:26px;text-align:center"><div style="font-size:2rem;font-weight:900;color:#fff;letter-spacing:4px">✚ BLOODLINK</div><div style="font-size:0.68rem;color:rgba(255,255,255,0.8);letter-spacing:2px;margin-top:4px">DONOR REGISTRATION CONFIRMED</div></div><div style="padding:28px"><h2 style="color:#00E676;margin:0 0 8px">You're now a BloodLink Donor ✅</h2><p style="color:#999;font-size:0.88rem;margin:0 0 18px">Dear <strong style="color:#fff">${d.name}</strong>, thank you for choosing to save lives.</p><div style="background:#131320;border:1px solid rgba(255,255,255,0.06);border-radius:12px;padding:18px;margin-bottom:16px">${[['Blood Group',`<span style="color:#FF1744;font-weight:800;font-size:1.15rem">${d.bloodGroup}</span>`],['Name',d.name],['Phone',d.phone],['City',d.city||'—'],['Status','<span style="color:#00E676;font-weight:700">✅ Active & Visible</span>']].map(([k,v])=>`<div style="display:flex;gap:12px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.04)"><div style="width:100px;font-size:0.74rem;color:#555">${k}</div><div style="font-size:0.8rem;color:#ddd">${v}</div></div>`).join('')}</div></div><div style="padding:12px 28px;border-top:1px solid rgba(255,255,255,0.05);text-align:center;font-size:0.63rem;color:#333">BloodLink v2.0 © 2025</div></div></body></html>`;

const urgentEmail = (req,d) => `<html><body style="margin:0;background:#05050A;font-family:'Segoe UI',sans-serif"><div style="max-width:480px;margin:32px auto;background:#0E0E18;border-radius:18px;overflow:hidden;border:1px solid rgba(220,20,60,0.3)"><div style="background:#DC143C;padding:18px 24px;text-align:center"><div style="font-size:1.9rem;font-weight:900;color:#fff;letter-spacing:4px">🆘 URGENT</div><div style="font-size:0.68rem;color:rgba(255,255,255,0.85);letter-spacing:2px;margin-top:4px">BLOODLINK EMERGENCY ALERT</div></div><div style="padding:24px"><p style="color:#bbb;font-size:0.88rem;margin:0 0 14px">Dear <strong style="color:#fff">${d.name}</strong>,</p><p style="color:#ccc;font-size:0.86rem;line-height:1.7;margin:0 0 16px">A patient urgently needs <strong style="color:#FF1744">${req.bloodGroup}</strong> blood near you.</p><div style="background:#131320;border:1px solid rgba(220,20,60,0.15);border-radius:10px;padding:14px;margin-bottom:16px">${[['Patient',req.patientName],['Blood',`<strong style="color:#FF1744">${req.bloodGroup}</strong>`],['Hospital',req.hospital],['Contact',req.contactPhone],['Urgency',req.urgency.toUpperCase()]].map(([k,v])=>`<div style="display:flex;gap:10px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.04)"><div style="width:90px;font-size:0.72rem;color:#555">${k}</div><div style="font-size:0.79rem;color:#ddd">${v}</div></div>`).join('')}</div><div style="text-align:center"><a href="tel:${req.contactPhone}" style="display:inline-block;background:linear-gradient(135deg,#DC143C,#FF1744);color:#fff;padding:11px 26px;border-radius:9px;text-decoration:none;font-weight:700;font-size:0.88rem">📞 Call: ${req.contactPhone}</a></div></div><div style="padding:12px 24px;border-top:1px solid rgba(255,255,255,0.05);text-align:center;font-size:0.63rem;color:#333">BloodLink — Saving Lives</div></div></body></html>`;

/* ── OTP Helpers ── */
async function genAndStoreOTP(phone, purpose) {
  const otp = String(Math.floor(100000 + Math.random()*900000));
  await OTP.deleteMany({ phone, purpose });
  await OTP.create({ phone, otp, purpose });
  return otp;
}
async function verifyOTPdb(phone, otp, purpose) {
  const r = await OTP.findOne({ phone, purpose });
  if (!r) return { ok:false, reason:'OTP not found.' };
  if (r.otp !== String(otp)) return { ok:false, reason:'Incorrect OTP.' };
  await OTP.deleteOne({ _id: r._id });
  return { ok: true };
}

/* ── Session Helpers ── */
async function mkSession(donorId) {
  const token = crypto.randomBytes(32).toString('hex');
  await Session.create({ token, donorId });
  return token;
}
async function mkUserSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await Session.create({ token, userId });
  return token;
}
async function getSessionDonor(auth) {
  if (!auth) return null;
  const token = auth.replace(/^Bearer /,'');
  const s = await Session.findOne({ token });
  if (!s || !s.donorId) return null;
  return Donor.findById(s.donorId);
}
async function getSessionUser(auth) {
  if (!auth) return null;
  const token = auth.replace(/^Bearer /,'');
  const s = await Session.findOne({ token });
  if (!s) return null;
  if (s.donorId) return Donor.findById(s.donorId);
  if (s.userId)  return User.findById(s.userId);
  return null;
}
async function requireDonor(req,res,next) {
  const d = await getSessionDonor(req.headers.authorization);
  if (!d) return res.status(401).json({success:false,message:'Authentication required.'});
  req.donor = d; next();
}
async function requireUser(req,res,next) {
  const u = await getSessionUser(req.headers.authorization);
  if (!u) return res.status(401).json({success:false,message:'Login required.'});
  req.currentUser = u; next();
}
async function mkAdminSession() {
  const token = crypto.randomBytes(32).toString('hex');
  await AdminSession.create({ token });
  return token;
}
async function requireAdmin(req,res,next) {
  const token = (req.headers.authorization||'').replace(/^Bearer /,'');
  const s = await AdminSession.findOne({ token });
  if (!s) return res.status(401).json({success:false,message:'Admin access required.'});
  next();
}

async function incrementStat(field) {
  await Stats.findOneAndUpdate({ key:'global' }, { $inc:{ [field]:1 } }, { upsert:true });
}
async function getStats() {
  return await Stats.findOne({ key:'global' }) || { totalRegistrations:0, totalSearches:0, totalRequests:0, livesImpacted:0 };
}

/* ══════════════════════════════════════════════
   SEED STATIC DATA (hospitals + cities)
══════════════════════════════════════════════ */
async function seedStaticData() {
  const hospitalCount = await Hospital.countDocuments();
  if (hospitalCount === 0) {
    await Hospital.insertMany([
      {_id:'h1',name:'Patna Medical College & Hospital',address:'Ashok Rajpath, Patna',phone:'0612-2300071',lat:25.6186,lng:85.1527,type:'hospital',city:'Patna',state:'Bihar'},
      {_id:'h2',name:'IGIMS Blood Bank',address:'Sheikhpura, Patna',phone:'0612-2297531',lat:25.6131,lng:85.1397,type:'bloodbank',city:'Patna',state:'Bihar'},
      {_id:'h3',name:'PMCH Blood Bank',address:'Patna City, Patna',phone:'0612-2670523',lat:25.5951,lng:85.2007,type:'bloodbank',city:'Patna',state:'Bihar'},
      {_id:'h4',name:'Nalanda Medical College',address:'Agamkuan, Patna',phone:'0612-2631116',lat:25.6057,lng:85.1379,type:'hospital',city:'Patna',state:'Bihar'},
      {_id:'h5',name:'Ruban Memorial Hospital',address:'Raja Bazaar, Patna',phone:'0612-6453700',lat:25.6082,lng:85.1614,type:'hospital',city:'Patna',state:'Bihar'},
      {_id:'h6',name:'Victoria Hospital Blood Bank',address:'Fort Road, Bengaluru',phone:'080-26701150',lat:12.9634,lng:77.5855,type:'bloodbank',city:'Bengaluru',state:'Karnataka'},
      {_id:'h7',name:'Kidwai Memorial Institute Blood Bank',address:'Hosur Road, Bengaluru',phone:'080-26094000',lat:12.9358,lng:77.6104,type:'bloodbank',city:'Bengaluru',state:'Karnataka'},
      {_id:'h8',name:'Manipal Hospital Blood Bank',address:'Old Airport Road, Bengaluru',phone:'080-25024444',lat:12.9591,lng:77.6479,type:'bloodbank',city:'Bengaluru',state:'Karnataka'},
      {_id:'h9',name:"St. Martha's Hospital Blood Bank",address:'Nrupathunga Road, Bengaluru',phone:'080-22861851',lat:12.9761,lng:77.5932,type:'bloodbank',city:'Bengaluru',state:'Karnataka'},
      {_id:'h10',name:'MS Ramaiah Blood Bank',address:'MSRIT Post, Bengaluru',phone:'080-23605555',lat:13.0198,lng:77.5621,type:'bloodbank',city:'Bengaluru',state:'Karnataka'},
      {_id:'h11',name:'Bangalore Medical College Blood Bank',address:'Fort, Bengaluru',phone:'080-26703170',lat:12.9638,lng:77.5831,type:'bloodbank',city:'Bengaluru',state:'Karnataka'},
      {_id:'h12',name:'Narayana Health Blood Bank',address:'Bommasandra, Bengaluru',phone:'080-71222222',lat:12.836,lng:77.6779,type:'bloodbank',city:'Bengaluru',state:'Karnataka'},
      {_id:'h13',name:'Sparsh Hospital',address:'Infantry Road, Bengaluru',phone:'080-45959595',lat:12.9792,lng:77.596,type:'hospital',city:'Bengaluru',state:'Karnataka'},
      {_id:'h14',name:'Fortis Hospital Bengaluru',address:'Bannerghatta Road, Bengaluru',phone:'080-66214444',lat:12.8874,lng:77.5976,type:'hospital',city:'Bengaluru',state:'Karnataka'},
      {_id:'h15',name:'Apollo Hospital Blood Bank',address:'Bannerghatta Road, Bengaluru',phone:'080-26304050',lat:12.8942,lng:77.5952,type:'bloodbank',city:'Bengaluru',state:'Karnataka'},
      {_id:'h16',name:'AIIMS Blood Bank',address:'Ansari Nagar, New Delhi',phone:'011-26588500',lat:28.5672,lng:77.21,type:'bloodbank',city:'Delhi',state:'Delhi'},
      {_id:'h17',name:'Safdarjung Hospital Blood Bank',address:'Ansari Nagar West, New Delhi',phone:'011-26165060',lat:28.5686,lng:77.2075,type:'bloodbank',city:'Delhi',state:'Delhi'},
      {_id:'h18',name:'KEM Hospital Blood Bank',address:'Acharya Donde Marg, Mumbai',phone:'022-24107000',lat:19.0008,lng:72.8411,type:'bloodbank',city:'Mumbai',state:'Maharashtra'},
      {_id:'h19',name:'Tata Memorial Blood Bank',address:'Dr E Borges Road, Mumbai',phone:'022-24177000',lat:19.0073,lng:72.8401,type:'bloodbank',city:'Mumbai',state:'Maharashtra'},
    ]);
    console.log('🏥 Hospitals seeded');
  }
  const cityCount = await City.countDocuments();
  if (cityCount === 0) {
    await City.insertMany([
      {_id:'c1',name:'Patna',state:'Bihar',lat:25.5941,lng:85.1376},
      {_id:'c2',name:'Bengaluru',state:'Karnataka',lat:12.9716,lng:77.5946},
      {_id:'c3',name:'Delhi',state:'Delhi',lat:28.6139,lng:77.209},
      {_id:'c4',name:'Mumbai',state:'Maharashtra',lat:19.076,lng:72.8777},
      {_id:'c5',name:'Chennai',state:'Tamil Nadu',lat:13.0827,lng:80.2707},
      {_id:'c6',name:'Gaya',state:'Bihar',lat:24.7914,lng:85.0002},
      {_id:'c7',name:'Ranchi',state:'Jharkhand',lat:23.3441,lng:85.3096},
    ]);
    console.log('🏙 Cities seeded');
  }
}

/* ══════════════════════════════════════════════
   ROUTES
══════════════════════════════════════════════ */

app.get('/api/health', async (_,res) => {
  const donors    = await Donor.countDocuments();
  const available = await Donor.countDocuments({ available:true, flagged:false });
  const requests  = await BloodRequest.countDocuments({ fulfilled:false });
  res.json({ status:'ok', version:'2.0.0-mongo', uptime:Math.round(process.uptime()), donors, available, requests, emailEnabled:emailOn(), ts:new Date().toISOString() });
});

app.get('/api/stats', async (_,res) => {
  const s           = await getStats();
  const totalDonors = await Donor.countDocuments();
  const availableDonors = await Donor.countDocuments({ available:true, flagged:false });
  const verifiedDonors  = await Donor.countDocuments({ proofFile:{ $exists:true, $ne:null } });
  const activeRequests  = await BloodRequest.countDocuments({ fulfilled:false });
  const hospitals       = await Hospital.countDocuments();
  const citiesCovered   = await City.countDocuments();
  res.json({ success:true, stats:{ ...s, totalDonors, availableDonors, verifiedDonors, activeRequests, hospitals, citiesCovered } });
});

app.get('/api/cities', async (_,res) => {
  const cities = await City.find();
  res.json({ success:true, cities });
});

app.get('/api/compatibility', (_,res) => res.json({ success:true, matrix:COMPAT }));

app.get('/api/donors', async (_,res) => {
  const donors = await Donor.find({ flagged:false });
  res.json({ success:true, count:donors.length, donors });
});

app.get('/api/hospitals', async (req,res) => {
  const lat = parseFloat(req.query.lat), lng = parseFloat(req.query.lng);
  let hospitals = await Hospital.find();
  if (!isNaN(lat) && !isNaN(lng)) {
    hospitals = hospitals
      .map(h => ({ ...h.toObject(), distance: hav(lat,lng,h.lat,h.lng) }))
      .sort((a,b) => a.distance - b.distance)
      .slice(0, 10);
  }
  res.json({ success:true, hospitals });
});

app.get('/api/requests', async (_,res) => {
  const active = await BloodRequest.find({ fulfilled:false, flagged:false }).sort({ postedAt:-1 });
  res.json({ success:true, count:active.length, requests:active });
});

/* Analytics */
app.get('/api/analytics/scarcity', async (_,res) => {
  const data = await Promise.all(BG_LIST.map(async bg => {
    const available = await Donor.countDocuments({ bloodGroup:bg, available:true, flagged:false });
    const total     = await Donor.countDocuments({ bloodGroup:bg, flagged:false });
    const demand    = await BloodRequest.countDocuments({ bloodGroup:bg, fulfilled:false });
    const scarcity  = available===0?'critical':available<=2?'low':available<=5?'moderate':'good';
    return { bloodGroup:bg, available, total, demand, scarcity };
  }));
  res.json({ success:true, data, updatedAt:new Date().toISOString() });
});

app.get('/api/analytics/cities', async (_,res) => {
  const cities = await City.find();
  const data = await Promise.all(cities.map(async city => {
    const totalDonors     = await Donor.countDocuments({ city:{ $regex:new RegExp(city.name,'i') } });
    const availableDonors = await Donor.countDocuments({ city:{ $regex:new RegExp(city.name,'i') }, available:true, flagged:false });
    const activeRequests  = await BloodRequest.countDocuments({ city:{ $regex:new RegExp(city.name,'i') }, fulfilled:false });
    return { ...city.toObject(), totalDonors, availableDonors, activeRequests };
  }));
  res.json({ success:true, cities:data });
});

/* ── User Registration ── */
app.post('/api/users/register', rateLimit(5,60000), upload.single('idProof'), async (req,res) => {
  try {
   const { name, age, city, email } = req.body;
    const cleanEmail = (email||'').trim().toLowerCase();
    if (!name?.trim())                            return res.status(400).json({success:false,message:'Name required.'});
    if (!isEmail(cleanEmail))                     return res.status(400).json({success:false,message:'Valid email required.'});
    if (!age||parseInt(age)<16||parseInt(age)>80) return res.status(400).json({success:false,message:'Valid age (16-80) required.'});
    if (!city?.trim())                            return res.status(400).json({success:false,message:'City required.'});
    if (await User.findOne({ email:cleanEmail })) return res.status(400).json({success:false,message:'Email already registered. Please sign in.'});
    if (await Donor.findOne({ email:cleanEmail }))return res.status(400).json({success:false,message:'Email already registered as a donor.'});
    const user = await User.create({ _id:uuid(), phone:'', name:name.trim(), age:parseInt(age), city:city.trim(), email:cleanEmail, idProofFile:req.file?req.file.filename:null });
    await incrementStat('totalRegistrations');
    const token = await mkUserSession(user._id);
    console.log(`\n👤 New user: ${user.name} (${cleanEmail})\n`);
    res.status(201).json({ success:true, message:'Profile created.', user, token, type:'user' });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── OTP ── */
// AFTER
app.post('/api/otp/send', rateLimit(10,60000), async (req,res) => {
  try {
    const { email, purpose='verify', name } = req.body;
    const cleanEmail = (email||'').trim().toLowerCase();
    if (!isEmail(cleanEmail)) return res.status(400).json({success:false,message:'Invalid email address.'});
    const otp = await genAndStoreOTP(cleanEmail, purpose);
    console.log(`\n🔑 OTP [${purpose}] → ${cleanEmail}: ${otp}\n`);
    if (emailOn()) sendMail(cleanEmail, `BloodLink OTP: ${otp}`, otpEmail(otp,purpose,name));
    res.json({ success:true, message:emailOn()?'OTP sent to your email.':`OTP: ${otp} (demo mode)`, demo:!emailOn(), otp:!emailOn()?otp:undefined });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.post('/api/otp/verify', rateLimit(20,60000), async (req,res) => {
  try {
    const { email, otp, purpose='verify' } = req.body;
    const r = await verifyOTPdb((email||'').trim().toLowerCase(), String(otp), purpose);
    if (!r.ok) return res.status(400).json({success:false,message:r.reason});
    res.json({ success:true, message:'OTP verified.' });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Auth ── */
// AFTER
app.post('/api/auth/login/request', rateLimit(10,60000), async (req,res) => {
  try {
    const email = (req.body.email||'').trim().toLowerCase();
    if (!isEmail(email)) return res.status(400).json({success:false,message:'Invalid email address.'});
    const donor   = await Donor.findOne({ email });
    const user    = !donor && await User.findOne({ email });
    const account = donor || user;
    if (!account) return res.status(404).json({success:false,message:'No account found with this email. Please register first.'});
    const otp = await genAndStoreOTP(email,'login');
    console.log(`\n🔑 LOGIN OTP (${donor?'donor':'user'}) → ${email}: ${otp}\n`);
    if (emailOn()) sendMail(email, `BloodLink Login: ${otp}`, otpEmail(otp,'login',account.name));
    res.json({ success:true, message:emailOn()?'OTP sent to your email.':`OTP: ${otp} (demo)`, demo:!emailOn(), otp:!emailOn()?otp:undefined, userName:account.name, userType:donor?'donor':'user' });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

// AFTER
app.post('/api/auth/login/verify', rateLimit(20,60000), async (req,res) => {
  try {
    const email = (req.body.email||'').trim().toLowerCase();
    const r = await verifyOTPdb(email, String(req.body.otp), 'login');
    if (!r.ok) return res.status(400).json({success:false,message:r.reason});
    const donor = await Donor.findOne({ email });
    if (donor) {
      const token = await mkSession(donor._id);
      return res.json({ success:true, message:'Welcome back, '+donor.name+'!', token, type:'donor', donor, user:donor });
    }
    const user = await User.findOne({ email });
    if (user) {
      const token = await mkUserSession(user._id);
      return res.json({ success:true, message:'Welcome back, '+user.name+'!', token, type:'user', user });
    }
    return res.status(404).json({success:false,message:'Account not found.'});
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.post('/api/auth/logout', async (req,res) => {
  const token = (req.headers.authorization||'').replace(/^Bearer /,'');
  await Session.deleteOne({ token });
  res.json({ success:true, message:'Logged out.' });
});

app.get('/api/auth/me', async (req,res) => {
  try {
    const u = await getSessionUser(req.headers.authorization);
    if (!u) return res.status(401).json({success:false,message:'Not authenticated.'});
    if (u.bloodGroup) {
      const cd = u.cooldownUntil && new Date(u.cooldownUntil) > new Date();
      return res.json({ success:true, type:'donor', donor:{ ...u.toObject(), cooldownActive:cd, cooldownDaysLeft:cd?Math.ceil((new Date(u.cooldownUntil)-new Date())/(864e5)):0 }, user:u });
    }
    return res.json({ success:true, type:'user', user:u });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.patch('/api/auth/profile', requireDonor, async (req,res) => {
  try {
    const d = req.donor;
    const { email, address, city } = req.body;
    if (email && !isEmail(email)) return res.status(400).json({success:false,message:'Invalid email.'});
    if (email)   d.email   = email.trim().toLowerCase();
    if (address) d.address = address.trim();
    if (city)    d.city    = city;
    d.updatedAt = new Date();
    await d.save();
    res.json({ success:true, donor:d });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Donor Search ── */
app.get('/api/donors/search', async (req,res) => {
  try {
    const { bloodGroup, lat, lng, compatibleMode, city } = req.query;
    const query = { available:true, flagged:false };
    if (bloodGroup && bloodGroup !== 'Any') {
      if (compatibleMode==='true' && COMPAT[bloodGroup]) query.bloodGroup = { $in: COMPAT[bloodGroup] };
      else query.bloodGroup = bloodGroup;
    }
    if (city && city !== 'Any') query.city = new RegExp(city,'i');
    const donors = await Donor.find(query);
    const uLat = lat?parseFloat(lat):null, uLng = lng?parseFloat(lng):null;
    const results = rankDonors(donors, uLat, uLng);
    await SearchHistory.create({ _id:uuid(), bloodGroup:bloodGroup||'Any', compatible:compatibleMode==='true', city:city||'Any', userLat:uLat, userLng:uLng, resultsCount:results.length, topResult:results[0]?{name:results[0].name,bloodGroup:results[0].bloodGroup,distance:results[0].distance}:null });
    await incrementStat('totalSearches');
    res.json({ success:true, count:results.length, donors:results });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Register Donor ── */
app.post('/api/donors/register', upload.single('proofFile'), async (req,res) => {
  try {
    const { name, bloodGroup, gender, age, phone, email, lat, lng, address, city, state, otp, faceVerified } = req.body;
    const cleanPhone = (phone||'').replace(/\s+/g,'');
    const errs = {};
    if (!name?.trim())     errs.name      = 'Full name required.';
    if (!isBG(bloodGroup)) errs.bloodGroup = 'Valid blood group required.';
    if (!isGender(gender)) errs.gender    = 'Gender required.';
    if (!isAge(age))       errs.age       = 'Age 18–65 required.';
    if (!cleanPhone)           errs.phone = 'Phone required.';
    else if (!isPhone(cleanPhone)) errs.phone = 'Invalid phone.';
    if (!email)                errs.email = 'Email required.';
    else if (!isEmail(email))  errs.email = 'Invalid email.';
    if (!lat||!lng)            errs.location = 'Location required.';
    if (!address?.trim())      errs.address = 'Address required.';
    if (!req.file)             errs.proofFile = 'Government ID required.';
    if (!errs.phone && await Donor.findOne({ phone:cleanPhone })) errs.phone = 'Phone already registered.';
    if (Object.keys(errs).length) {
      if (req.file) try { fs.unlinkSync(req.file.path); } catch {}
      return res.status(400).json({ success:false, message:'Validation failed.', errors:errs });
    }
    /* ── Server-side OTP verification (Fix #2) ── */
    /* ── Email OTP verification ── */
if (!otp) {
  if (req.file) try { fs.unlinkSync(req.file.path); } catch {}
  return res.status(400).json({ success:false, message:'OTP verification required before registration.' });
}
/* ── Email OTP verification ── */
if (!otp) {
  if (req.file) try { fs.unlinkSync(req.file.path); } catch {}
  return res.status(400).json({ success:false, message:'OTP verification required before registration.' });
}
const otpCheck = await verifyOTPdb(email.trim().toLowerCase(), String(otp), 'register');
if (!otpCheck.ok) {
  if (req.file) try { fs.unlinkSync(req.file.path); } catch {}
  return res.status(400).json({ success:false, message:'OTP verification failed: ' + otpCheck.reason });
}
    const stateCode = getStateCode(state||'');
    const donorId   = await generateDonorId(stateCode);
    const donor = await Donor.create({
      _id: donorId, name:name.trim(), bloodGroup, gender, age:parseInt(age),
      phone:cleanPhone, email:email.trim().toLowerCase(),
      lat:parseFloat(lat), lng:parseFloat(lng), address:address.trim(),
      city:city||'', state:state||'',
      available:true, phoneVerified:true,
      faceVerified: faceVerified||'unclear',
      proofFile:{ filename:req.file.filename, originalname:req.file.originalname, size:req.file.size, mimetype:req.file.mimetype },
    });
    await DonorHistory.create({ donorId:donor._id, action:'registered', snapshot:donor.toObject() });
    await incrementStat('totalRegistrations');
    console.log(`✅ ${donor.name} (${donor.bloodGroup}) — ${donor.phone} — face: ${donor.faceVerified}`);
    sendMail(donor.email, `✅ Registered as ${donor.bloodGroup} donor — PULSE`, regEmail(donor));
    const token = await mkSession(donor._id);
    const donorObj = donor.toObject();
    donorObj.id = donor._id;
    res.status(201).json({ success:true, message:`${donor.name} registered as ${donor.bloodGroup} donor.`, donor:donorObj, token });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Save Donor Photo ── */
app.post('/api/donors/photo', requireDonor, async (req,res) => {
  try {
    const { photoData } = req.body;
    const donor = req.donor;
    if (!photoData) return res.status(400).json({success:false,message:'Missing photo data.'});
    const base64   = photoData.replace(/^data:image\/\w+;base64,/,'');
    const filename = 'photo_'+donor._id+'.jpg';
    fs.writeFileSync(path.join(UPLOAD_DIR,filename), Buffer.from(base64,'base64'));
    donor.photoFile  = filename;
    donor.updatedAt  = new Date();
    await donor.save();
    res.json({ success:true, photoFile:filename });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.delete('/api/donors/photo', requireDonor, async (req,res) => {
  try {
    const donor = req.donor;
    if (donor.photoFile) {
      const fp = path.join(UPLOAD_DIR,donor.photoFile);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
    donor.photoFile = null; donor.updatedAt = new Date();
    await donor.save();
    res.json({ success:true, message:'Photo removed.' });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Donor Availability ── */
app.patch('/api/donors/availability', requireDonor, async (req,res) => {
  try {
    const donor = req.donor;
    const { available } = req.body;
    if (available && donor.cooldownUntil && new Date(donor.cooldownUntil) > new Date()) {
      const days = Math.ceil((new Date(donor.cooldownUntil)-new Date())/(864e5));
      return res.status(400).json({success:false,message:`Cooldown active: ${days} days remaining.`,cooldownUntil:donor.cooldownUntil,cooldownDaysLeft:days});
    }
    donor.available   = typeof available==='boolean' ? available : !donor.available;
    donor.updatedAt   = new Date();
    if (!donor.available) { donor.lastDonated=new Date().toISOString().slice(0,10); donor.cooldownUntil=new Date(Date.now()+90*864e5).toISOString(); }
    await donor.save();
    res.json({ success:true, message:'Status updated.', donor });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.get('/api/donors/profile/:phone', async (req,res) => {
  try {
    const donor = await Donor.findOne({ phone:req.params.phone.replace(/\s+/g,'') });
    if (!donor) return res.status(404).json({success:false,message:'Donor not found.'});
    res.json({ success:true, donor });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Blood Requests ── */
app.post('/api/requests', rateLimit(20,60000), requireUser, async (req,res) => {
  try {
    const { patientName, bloodGroup, hospital, contactPhone, unitsNeeded, urgency, message, lat, lng, city } = req.body;
    const errs = {};
    if (!patientName?.trim())                    errs.patientName  = 'Patient name required.';
    if (!isBG(bloodGroup))                       errs.bloodGroup   = 'Valid blood group required.';
    if (!hospital?.trim())                       errs.hospital     = 'Hospital required.';
    if (!contactPhone||!isPhone(contactPhone))   errs.contactPhone = 'Valid contact phone required.';
    if (!['critical','urgent','moderate'].includes(urgency)) errs.urgency = 'Invalid urgency.';
    if (Object.keys(errs).length) return res.status(400).json({success:false,errors:errs});
    const poster = req.currentUser;
    const existing = await BloodRequest.findOne({ fulfilled:false, postedById:poster._id });
    if (existing) return res.status(400).json({success:false,message:'You already have an active request.'});
    const request = await BloodRequest.create({
      _id:uuid(), patientName:patientName.trim(), bloodGroup, hospital:hospital.trim(),
      contactPhone:(contactPhone||'').replace(/\s+/g,''), unitsNeeded:parseInt(unitsNeeded)||1,
      urgency:urgency||'urgent', message:(message||'').trim(),
      lat:parseFloat(lat)||25.5941, lng:parseFloat(lng)||85.1376,
      city:city||'', postedById:poster._id, postedByName:poster.name, postedByPhone:poster.phone,
      expiresAt:new Date(Date.now()+AUTO_EXPIRY_HOURS*3.6e6),
    });
    await incrementStat('totalRequests');
    const compatible = COMPAT[bloodGroup] || [bloodGroup];
    const nearby = await Donor.find({ available:true, flagged:false, email:{ $ne:null }, bloodGroup:{ $in:compatible } });
    const toNotify = nearby
      .map(d => ({ ...d.toObject(), distance:hav(request.lat,request.lng,d.lat,d.lng) }))
      .filter(d => d.distance <= 30)
      .sort((a,b) => a.distance-b.distance)
      .slice(0,15);
    for (const d of toNotify) sendMail(d.email, `🆘 URGENT: ${bloodGroup} blood needed at ${hospital}`, urgentEmail(request,d));
    console.log(`🆘 ${bloodGroup} for ${patientName} @ ${hospital} — ${toNotify.length} notified`);
    res.status(201).json({ success:true, message:'Request posted.', request, notified:toNotify.length });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.patch('/api/requests/:id/fulfill', requireUser, async (req,res) => {
  try {
    const r = await BloodRequest.findById(req.params.id);
    if (!r) return res.status(404).json({success:false,message:'Not found.'});
    if (r.fulfilled) return res.status(400).json({success:false,message:'Already fulfilled.'});
    r.fulfilled=true; r.fulfilledAt=new Date().toISOString(); r.fulfilledBy=req.currentUser._id||req.body.donorId||null;
    await r.save();
    await Stats.findOneAndUpdate({ key:'global' }, { $inc:{ livesImpacted:1 } }, { upsert:true });
    res.json({ success:true, message:'Marked fulfilled.', request:r });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.get('/api/requests/mine', requireUser, async (req,res) => {
  try {
    const mine = await BloodRequest.find({
      $or:[{ postedById:req.currentUser._id }, { contactPhone:req.currentUser.phone }]
    }).sort({ postedAt:-1 });
    res.json({ success:true, requests:mine });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.post('/api/requests/:id/respond', rateLimit(10,60000), async (req,res) => {
  try {
    const r = await BloodRequest.findById(req.params.id);
    if (!r) return res.status(404).json({success:false,message:'Request not found.'});
    if (r.fulfilled) return res.status(400).json({success:false,message:'Request already fulfilled.'});
    const donor = await getSessionUser(req.headers.authorization);
    if (!donor) return res.status(401).json({success:false,message:'Login required.'});
    if (r.responses.find(x => x.donorId===String(donor._id))) return res.status(400).json({success:false,message:'Already responded.'});
    const response = { donorId:String(donor._id), donorName:donor.name, donorPhone:donor.phone, donorBloodGroup:donor.bloodGroup, respondedAt:new Date().toISOString() };
    r.responses.push(response);
    await r.save();
    res.json({ success:true, message:'Response recorded.', response });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Reports ── */
app.post('/api/reports', rateLimit(5,60000), async (req,res) => {
  try {
    const { donorId, reason, reportedBy } = req.body;
    if (!donorId||!reason) return res.status(400).json({success:false,message:'donorId and reason required.'});
    const donor = await Donor.findById(donorId);
    if (!donor) return res.status(404).json({success:false,message:'Donor not found.'});
    await Report.create({ _id:uuid(), donorId, reason:reason.trim(), reportedBy:reportedBy||'anonymous' });
    donor.reportCount = (donor.reportCount||0) + 1;
    if (donor.reportCount >= 3 && !donor.flagged) { donor.flagged=true; console.log(`🚩 ${donor.name} auto-flagged`); }
    await donor.save();
    res.json({ success:true, message:'Report submitted.' });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.post('/api/requests/:id/report', rateLimit(5,60000), async (req,res) => {
  try {
    const r = await BloodRequest.findById(req.params.id);
    if (!r) return res.status(404).json({success:false,message:'Request not found.'});
    if (r.fulfilled) return res.status(400).json({success:false,message:'Request already fulfilled.'});
    const { reason, reportedBy } = req.body;
    if (!reason) return res.status(400).json({success:false,message:'Reason required.'});
    const reporterKey = reportedBy||(req.ip||'anon');
    if (r.requestReports.find(x => x.reportedBy===reporterKey)) return res.status(400).json({success:false,message:'Already reported.'});
    r.requestReports.push({ id:uuid(), reason:reason.trim(), reportedBy:reporterKey, createdAt:new Date().toISOString() });
    r.reportCount = (r.reportCount||0) + 1;
    if (r.reportCount >= 3 && !r.flagged) { r.flagged=true; r.fulfilled=true; r.flaggedAt=new Date().toISOString(); r.flagReason='Auto-flagged: 3 reports'; console.log(`🚩 Request ${r._id} auto-flagged`); }
    await r.save();
    res.json({ success:true, message:'Report submitted.', reportCount:r.reportCount, autoFlagged:r.flagged||false });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Saved Alerts ── */
app.post('/api/alerts/save', async (req,res) => {
  try {
    const { phone, bloodGroup, city } = req.body;
    if (!phone||!bloodGroup) return res.status(400).json({success:false,message:'phone and bloodGroup required.'});
    const p = (phone||'').replace(/\s+/g,'');
    await SavedAlert.deleteMany({ phone:p, bloodGroup });
    await SavedAlert.create({ _id:uuid(), phone:p, bloodGroup, city:city||'Any' });
    res.json({ success:true, message:'Alert saved.' });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.delete('/api/alerts/save', async (req,res) => {
  try {
    const p = (req.body.phone||'').replace(/\s+/g,'');
    await SavedAlert.deleteMany({ phone:p, bloodGroup:req.body.bloodGroup });
    res.json({ success:true });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Drafts ── */
app.post('/api/draft', async (req,res) => {
  try {
    const { phone, ...f } = req.body;
    if (!phone) return res.status(400).json({success:false});
    await Draft.findOneAndUpdate({ phone }, { ...f, savedAt:new Date() }, { upsert:true });
    res.json({ success:true });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});
app.get('/api/draft/:phone', requireUser, async (req,res) => {
  try {
    /* Only allow user to fetch their own draft */
    const requestedPhone = req.params.phone;
    const sessionPhone   = req.currentUser.phone;
    if (requestedPhone !== sessionPhone)
      return res.status(403).json({success:false,message:'Access denied.'});
    const draft = await Draft.findOne({ phone:requestedPhone });
    res.json({ success:true, draft:draft||null });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});
app.delete('/api/draft/:phone', async (req,res) => {
  try {
    await Draft.deleteOne({ phone:req.params.phone });
    res.json({ success:true });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── History ── */
app.get('/api/history/donors', async (_,res) => {
  try {
    const history = await DonorHistory.find().sort({ timestamp:-1 }).limit(100);
    res.json({ success:true, history });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});
app.get('/api/history/searches', async (_,res) => {
  try {
    const history = await SearchHistory.find().sort({ timestamp:-1 }).limit(100);
    res.json({ success:true, history });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});
app.delete('/api/history/clear', requireAdmin, async (req,res) => {
  try {
    const { type } = req.query;
    if (type==='searches'||type==='all') await SearchHistory.deleteMany({});
    if (type==='donors'||type==='all')   await DonorHistory.deleteMany({});
    res.json({ success:true });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── CSV Export ── */
app.get('/api/export/donors', requireAdmin, async (_,res) => {
  try {
    const donors = await Donor.find();
    const h = ['ID','Name','Blood Group','Gender','Age','Phone','Email','City','Available','Face Verified','Registered'];
    const rows = donors.map(d => [d._id,d.name,d.bloodGroup,d.gender,d.age,d.phone,d.email,d.city||'',d.available?'Yes':'No',d.faceVerified||'unclear',d.registeredAt]);
    const csv = [h,...rows].map(r=>r.join(',')).join('\n');
    res.setHeader('Content-Type','text/csv'); res.setHeader('Content-Disposition','attachment;filename="donors.csv"'); res.send(csv);
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});
app.get('/api/export/requests', requireAdmin, async (_,res) => {
  try {
    const requests = await BloodRequest.find();
    const h = ['ID','Patient','Blood Group','Hospital','City','Units','Urgency','Contact','Posted','Fulfilled'];
    const rows = requests.map(r => [r._id,r.patientName,r.bloodGroup,(r.hospital||'').replace(/,/g,';'),r.city||'',r.unitsNeeded,r.urgency,r.contactPhone,r.postedAt,r.fulfilled?'Yes':'No']);
    const csv = [h,...rows].map(r=>r.join(',')).join('\n');
    res.setHeader('Content-Type','text/csv'); res.setHeader('Content-Disposition','attachment;filename="requests.csv"'); res.send(csv);
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Admin ── */
app.post('/api/admin/login', rateLimit(5,900000), async (req,res) => {
  try {
    const { username, password } = req.body;
    if (username!==ADMIN_USER||password!==ADMIN_PASSWORD) return res.status(401).json({success:false,message:'Invalid credentials.'});
    const token = await mkAdminSession();
    res.json({ success:true, token, message:'Admin login successful.' });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.get('/api/admin/dashboard', requireAdmin, async (_,res) => {
  try {
    const s = await getStats();
    const bgDist = await Promise.all(BG_LIST.map(async bg => ({
      bg,
      total:    await Donor.countDocuments({ bloodGroup:bg }),
      available:await Donor.countDocuments({ bloodGroup:bg, available:true, flagged:false }),
      demand:   await BloodRequest.countDocuments({ bloodGroup:bg, fulfilled:false }),
    })));
    const totalRequests    = await BloodRequest.countDocuments();
    const fulfilledRequests= await BloodRequest.countDocuments({ fulfilled:true });
    const fillRate = totalRequests ? Math.round(fulfilledRequests/totalRequests*100) : 0;
    const overview = {
      totalDonors:     await Donor.countDocuments(),
      availableDonors: await Donor.countDocuments({ available:true, flagged:false }),
      verifiedDonors:  await Donor.countDocuments({ proofFile:{ $exists:true, $ne:null } }),
      faceVerifiedDonors: await Donor.countDocuments({ faceVerified:'match' }),
      flaggedDonors:   await Donor.countDocuments({ flagged:true }),
      totalRequests, activeRequests: await BloodRequest.countDocuments({ fulfilled:false }),
      fulfilledRequests, fulfillmentRate:fillRate,
      livesImpacted:s.livesImpacted, totalSearches:s.totalSearches,
      cities: await City.countDocuments(),
    };
    const flaggedDonors  = await Donor.find({ flagged:true });
    const recentDonors   = await Donor.find().sort({ registeredAt:-1 }).limit(10);
    const recentRequests = await BloodRequest.find().sort({ postedAt:-1 }).limit(10);
    const reports        = await Report.find().sort({ createdAt:-1 }).limit(50);
    res.json({ success:true, overview, bgDist, flaggedDonors, recentDonors, recentRequests, reports });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.get('/api/admin/donors', requireAdmin, async (_,res) => {
  try {
    const donors  = await Donor.find().sort({ registeredAt:-1 });
    const reports = await Report.find().sort({ createdAt:-1 });
    res.json({ success:true, donors, reports });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.get('/api/admin/requests-all', requireAdmin, async (_,res) => {
  try {
    const requests = await BloodRequest.find().sort({ postedAt:-1 }).limit(500);
    res.json({ success:true, requests });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.get('/api/admin/users', requireAdmin, async (_,res) => {
  try {
    const users = await User.find().sort({ registeredAt:-1 });
    res.json({ success:true, users });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.patch('/api/admin/donors/:id/flag', requireAdmin, async (req,res) => {
  try {
    const d = await Donor.findById(req.params.id);
    if (!d) return res.status(404).json({success:false,message:'Not found.'});
    d.flagged = req.body.flagged !== false; d.updatedAt = new Date();
    await d.save();
    res.json({ success:true, message:`Donor ${d.flagged?'flagged':'unflagged'}.`, donor:d });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.patch('/api/admin/donors/:id/face-verify', requireAdmin, async (req,res) => {
  try {
    const d = await Donor.findById(req.params.id);
    if (!d) return res.status(404).json({success:false,message:'Not found.'});
    const allowed = ['match','no-match','unclear'];
    if (!allowed.includes(req.body.verdict)) return res.status(400).json({success:false,message:'Invalid verdict.'});
    d.faceVerified = req.body.verdict; d.updatedAt = new Date();
    await d.save();
    res.json({ success:true, message:`Face verification set to: ${d.faceVerified}`, donor:d });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.delete('/api/admin/donors/:id', requireAdmin, async (req,res) => {
  try {
    const d = await Donor.findByIdAndDelete(req.params.id);
    if (!d) return res.status(404).json({success:false,message:'Not found.'});
    console.log(`🗑 Admin deleted: ${d.name}`);
    res.json({ success:true, message:'Donor deleted.' });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

app.patch('/api/admin/requests/:id', requireAdmin, async (req,res) => {
  try {
    const r = await BloodRequest.findById(req.params.id);
    if (!r) return res.status(404).json({success:false,message:'Not found.'});
    if (req.body.fulfilled !== undefined) { r.fulfilled=req.body.fulfilled; if(r.fulfilled){ r.fulfilledAt=new Date().toISOString(); await Stats.findOneAndUpdate({key:'global'},{$inc:{livesImpacted:1}},{upsert:true}); } }
    if (req.body.flagged  !== undefined) { r.flagged=req.body.flagged; if(r.flagged) r.flaggedAt=new Date().toISOString(); }
    await r.save();
    res.json({ success:true, request:r });
  } catch(e) { res.status(500).json({success:false,message:e.message}); }
});

/* ── Face Verification via Claude Vision ── */
app.post('/api/verify-face', async (req,res) => {
  const { selfie, idProof, proofMime } = req.body;
  if (!selfie||!idProof) return res.json({ verdict:'unclear' });
  if (!ANTHROPIC_API_KEY) { console.warn('⚠️  ANTHROPIC_API_KEY not set'); return res.json({ verdict:'unclear' }); }
  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'x-api-key':ANTHROPIC_API_KEY, 'anthropic-version':'2023-06-01' },
      body: JSON.stringify({
        model:'claude-sonnet-4-6',
        max_tokens:20,
        messages:[{ role:'user', content:[
          { type:'image', source:{ type:'base64', media_type:'image/jpeg', data:selfie } },
          { type:'image', source:{ type:'base64', media_type:proofMime||'image/jpeg', data:idProof } },
          { type:'text', text:'Image 1 is a live selfie taken during donor registration. Image 2 is a government ID (Aadhaar/PAN/Driving Licence). Do the faces appear to be the same person? Reply with exactly one word only: match, no-match, or unclear.' },
        ]}],
      }),
    });
    const data = await response.json();
    const verdict = (data.content?.[0]?.text||'').trim().toLowerCase().replace(/[^a-z-]/g,'');
    console.log(`🔍 Face verification: ${verdict}`);
    if (verdict==='match')    return res.json({ verdict:'match' });
    if (verdict==='no-match') return res.json({ verdict:'no-match' });
    return res.json({ verdict:'unclear' });
  } catch(e) { console.error('Face verify error:',e.message); return res.json({ verdict:'unclear' }); }
});

/* ── Static files ── */
/* Admin panel — secret via POST body (more secure) or query param (legacy) */
app.post('/admin', async (req,res) => {
  if (req.body.secret !== ADMIN_SECRET) return res.status(401).json({success:false,message:'Invalid secret.'});
  const p = path.join(__dirname,'admin.html');
  if (!fs.existsSync(p)) return res.status(404).send('admin.html not found.');
  res.sendFile(p);
});
app.get('/admin', (req,res) => {
  /* Query param access retained for dev convenience — avoid in production */
  if (req.query.secret !== ADMIN_SECRET) return res.status(404).send('Not found.');
  const p = path.join(__dirname,'admin.html');
  if (!fs.existsSync(p)) return res.status(404).send('admin.html not found.');
  res.sendFile(p);
});
app.get('/', (req,res) => {
  const p = path.join(__dirname,'bl.html');
  if (fs.existsSync(p)) res.sendFile(p);
  else res.send('BloodLink API running on MongoDB.');
});

/* ── 404 & Error ── */
app.use((_,res) => res.status(404).json({success:false,message:'Endpoint not found.'}));
app.use((err,_,res,__) => { console.error('Error:',err.message); res.status(500).json({success:false,message:err.message}); });

/* ── Auto-Expiry Cron (every 15 min) ── */
setInterval(async () => {
  try {
    /* Use expiresAt field — set at request creation time — not a recalculated cutoff */
    const expired = await BloodRequest.find({ fulfilled:false, flagged:false, expiresAt:{ $lt:new Date() } });
    for (const r of expired) {
      r.fulfilled = true; r.expiredAt = new Date().toISOString(); r.expiredReason = `Auto-expired after ${AUTO_EXPIRY_HOURS} hours`;
      await r.save();
      const poster = await Donor.findById(r.postedById) || await User.findById(r.postedById);
      if (poster?.email) sendMail(poster.email, `⏰ Your blood request for ${r.patientName} has expired`, `<p>Your request for ${r.patientName} (${r.bloodGroup}) has expired. Post a new one if still needed.</p>`);
      console.log(`⏰ Expired: ${r.patientName} (${r.bloodGroup})`);
    }
    if (expired.length > 0) console.log(`⏰ Auto-expired ${expired.length} request(s)`);
  } catch(e) { console.error('Expiry cron error:',e.message); }
}, 15 * 60 * 1000);

/* ══════════════════════════════════════════════
   START SERVER
══════════════════════════════════════════════ */
mongoose.connect(MONGO_URI)
  .then(async () => {
    console.log(`✅ MongoDB connected → ${MONGO_URI}`);
    await seedStaticData();
    app.listen(PORT, () => {
      console.log(`\n╔${'═'.repeat(54)}╗`);
      console.log(`║  🩸  BloodLink v2.0 — MongoDB Edition              ║`);
      console.log(`║  🌐  API: http://localhost:${PORT}                      ║`);
      console.log(`║  🔐  Admin: http://localhost:${PORT}/admin?secret=${ADMIN_SECRET.slice(0,10)}... ║`);
      console.log(`║  👤  Admin login: ${ADMIN_USER} / ${ADMIN_PASSWORD}${''.padEnd(Math.max(0,28-ADMIN_USER.length-ADMIN_PASSWORD.length),' ')}║`);
      console.log(`║  📧  Email: ${emailOn()?'✅ '+EMAIL_USER.slice(0,20):'⚠️  Demo mode (OTPs in console)   '}  ║`);
      console.log(`╚${'═'.repeat(54)}╝\n`);
    });
  })
  .catch(err => {
    console.error('❌ MongoDB connection failed:', err.message);
    console.error('   Make sure MongoDB is running: mongod');
    process.exit(1);
  });
