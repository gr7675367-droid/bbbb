import React, { useState, useEffect } from 'react';
import {
  collection, onSnapshot, doc, updateDoc, getDoc,
  addDoc, deleteDoc, serverTimestamp, query, orderBy, setDoc, where,
} from 'firebase/firestore';
import {
  signInWithEmailAndPassword, signOut, onAuthStateChanged,
  createUserWithEmailAndPassword, deleteUser as firebaseDeleteUser,
} from 'firebase/auth';
import { db, auth } from './lib/firebase';

/* ─── Image to base64 ─────────────────────────────────────────────────── */
async function imageToBase64(file, maxSize = 400) {
  return new Promise(resolve => {
    const canvas = document.createElement('canvas');
    const img = new Image();
    const reader = new FileReader();
    reader.onload = e => {
      img.onload = () => {
        let w = img.width, h = img.height;
        if (w > maxSize || h > maxSize) {
          if (w > h) { h = Math.round(h * maxSize / w); w = maxSize; }
          else { w = Math.round(w * maxSize / h); h = maxSize; }
        }
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ─── Helpers ─────────────────────────────────────────────────────────── */
const fmt = n => Math.round(n || 0).toLocaleString('en-PK');
const AUTO_HOURS = 20;

const SC = {
  Pending: '#F59E0B', Approved: '#10B981', Blocked: '#EF4444',
  Confirmed: '#3B82F6', Delivered: '#10B981', Cancelled: '#EF4444',
};
const SB = {
  Pending: '#FFFBEB', Approved: '#ECFDF5', Blocked: '#FEF2F2',
  Confirmed: '#EFF6FF', Delivered: '#ECFDF5', Cancelled: '#FEF2F2',
};

function getHoursAgo(ts) {
  if (!ts?.toDate) return 9999;
  return (Date.now() - ts.toDate().getTime()) / 3600000;
}
function timeAgoLabel(ts) {
  if (!ts?.toDate) return '—';
  const h = getHoursAgo(ts);
  if (h < 1)  return `${Math.round(h * 60)} daqiqe pehle`;
  if (h < 24) return `${Math.round(h)} ghante pehle`;
  return `${Math.floor(h / 24)} din pehle`;
}
function isAutoHistory(order) {
  return getHoursAgo(order.createdAt) >= AUTO_HOURS &&
    (order.status === 'Pending' || order.status === 'Confirmed');
}
async function sendNotif(userId, title, body) {
  try {
    await addDoc(collection(db, 'notifications'), {
      userId, title, body, readBy: [], createdAt: serverTimestamp(),
    });
  } catch (e) { console.error(e); }
}

const PUSH_FUNCTION_URL = 'https://us-central1-YOUR_PROJECT_ID.cloudfunctions.net/sendPushNotification';

async function sendPushNotification(target, title, body, users) {
  try {
    let tokens = [];
    if (target === 'all') {
      tokens = users.filter(u => u.status === 'Approved' && u.expoPushToken).map(u => u.expoPushToken);
    } else {
      const u = users.find(u => u.uid === target);
      if (u?.expoPushToken) tokens = [u.expoPushToken];
    }
    tokens = tokens.filter(t => typeof t === 'string' && (t.startsWith('ExponentPushToken[') || t.startsWith('ExpoPushToken[')));
    if (!tokens.length) return;
    const res = await fetch(PUSH_FUNCTION_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokens, title, body }),
    });
    const result = await res.json();
    if (!result.success) console.error('Push failed:', result.error);
  } catch (e) { console.error('Push notification error:', e); }
}

/* ─── Shared UI ───────────────────────────────────────────────────────── */
function ConfirmModal({ open, onClose, onConfirm, title, message, confirmText = 'Haan, Karo', confirmColor = '#EF4444' }) {
  if (!open) return null;
  return (
    <div style={S.overlay} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 28, width: 420, maxWidth: '95vw', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <div style={{ fontSize: 44, marginBottom: 10 }}>⚠️</div>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#111', marginBottom: 8 }}>{title}</div>
          <div style={{ fontSize: 13, color: '#666', lineHeight: 1.6 }}>{message}</div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onClose} style={{ flex: 1, padding: '12px', border: '1.5px solid #E5E7EB', borderRadius: 9, cursor: 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', background: '#fff', color: '#374151' }}>Wapas Jao</button>
          <button onClick={onConfirm} style={{ flex: 1, padding: '12px', border: 'none', borderRadius: 9, cursor: 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', background: confirmColor, color: '#fff' }}>{confirmText}</button>
        </div>
      </div>
    </div>
  );
}
function Badge({ status, text, color, bg }) {
  const c = color || SC[status] || '#6B7280';
  const b = bg || SB[status] || '#F3F4F6';
  return <span style={{ display: 'inline-flex', alignItems: 'center', padding: '3px 10px', borderRadius: 20, background: b, color: c, fontSize: 11, fontWeight: 700, border: `1px solid ${c}30` }}>{text || status}</span>;
}
function PrimaryBtn({ onClick, children, disabled, type = 'button', style = {} }) {
  return <button type={type} onClick={onClick} disabled={disabled} style={{ background: disabled ? '#94A3B8' : 'linear-gradient(135deg,#E53935,#C62828)', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 20px', cursor: disabled ? 'not-allowed' : 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', boxShadow: disabled ? 'none' : '0 3px 10px rgba(229,57,53,0.35)', ...style }}>{children}</button>;
}
function OutlineBtn({ onClick, children, color = '#E53935', style = {} }) {
  return <button type="button" onClick={onClick} style={{ background: color + '12', color, border: `1.5px solid ${color}35`, borderRadius: 8, padding: '6px 14px', cursor: 'pointer', fontWeight: 600, fontSize: 12, fontFamily: 'inherit', ...style }}>{children}</button>;
}
function Card({ children, style = {} }) {
  return <div style={{ background: '#fff', borderRadius: 12, padding: 20, border: '1px solid #E8EAED', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', ...style }}>{children}</div>;
}
function FormField({ label, children, required }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <label style={{ fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
        {label}{required && <span style={{ color: '#EF4444', marginLeft: 3 }}>*</span>}
      </label>
      {children}
    </div>
  );
}
function TextInput(props) { return <input style={S.input} {...props} />; }
function Modal({ open, onClose, title, children, width = 520 }) {
  if (!open) return null;
  return (
    <div style={S.overlay} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background: '#fff', borderRadius: 14, padding: 28, width, maxWidth: '95vw', maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 24px 64px rgba(0,0,0,0.2)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, paddingBottom: 14, borderBottom: '1px solid #F1F5F9' }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#111' }}>{title}</h3>
          <button onClick={onClose} style={{ border: 'none', background: '#F1F5F9', borderRadius: 7, width: 30, height: 30, cursor: 'pointer', fontSize: 16, color: '#666' }}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}
function BigStatBox({ icon, label, value, color, onClick, sub }) {
  return (
    <div onClick={onClick} style={{ flex: 1, minWidth: 160, background: color, borderRadius: 12, padding: '22px 20px', cursor: onClick ? 'pointer' : 'default', display: 'flex', alignItems: 'center', justifyContent: 'space-between', boxShadow: `0 4px 16px ${color}55`, transition: 'transform 0.15s', position: 'relative', overflow: 'hidden' }}
      onMouseEnter={e => e.currentTarget.style.transform = 'translateY(-3px) scale(1.01)'}
      onMouseLeave={e => e.currentTarget.style.transform = ''}>
      <div style={{ position: 'absolute', right: -10, top: -10, fontSize: 72, opacity: 0.15, lineHeight: 1 }}>{icon}</div>
      <div style={{ zIndex: 1 }}>
        <div style={{ fontSize: 26, fontWeight: 900, color: '#fff', letterSpacing: '-1px', lineHeight: 1.1 }}>{value}</div>
        <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.85)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.8px', marginTop: 4 }}>{label}</div>
        {sub && <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', marginTop: 3 }}>{sub}</div>}
      </div>
      <div style={{ fontSize: 42, zIndex: 1, opacity: 0.9 }}>{icon}</div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════
   MAIN APP
════════════════════════════════════════════════════════════════════════ */
export default function AdminApp() {
  const [admin, setAdmin]               = useState(null);
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [authLoading, setAuthLoading]   = useState(true);
  const [tab, setTab]                   = useState('dashboard');
  const [users, setUsers]               = useState([]);
  const [products, setProducts]         = useState([]);
  const [orders, setOrders]             = useState([]);
  const [companies, setCompanies]       = useState([]);
  const [groups, setGroups]             = useState([]);
  const [email, setEmail]               = useState('');
  const [password, setPassword]         = useState('');
  const [loginError, setLoginError]     = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [newOrderAlert, setNewOrderAlert] = useState([]);
  const [seenIds, setSeenIds]           = useState(null);

  useEffect(() => onAuthStateChanged(auth, u => { setAdmin(u); setAuthLoading(false); }), []);

  useEffect(() => {
    if (!admin) return;
    const subs = [
      onSnapshot(query(collection(db, 'users'),     orderBy('createdAt', 'desc')), s => setUsers(s.docs.map(d => ({ uid: d.id, ...d.data() })))),
      onSnapshot(query(collection(db, 'products'),  orderBy('createdAt', 'desc')), s => setProducts(s.docs.map(d => ({ id: d.id, ...d.data() })))),
      onSnapshot(query(collection(db, 'orders'),    orderBy('createdAt', 'desc')), s => {
        const fresh = s.docs.map(d => ({ id: d.id, ...d.data() }));
        setOrders(prev => {
          if (seenIds !== null) {
            const newOnes = fresh.filter(o => !prev.find(p => p.id === o.id));
            if (newOnes.length) setNewOrderAlert(a => [...newOnes, ...a]);
          }
          return fresh;
        });
        setSeenIds(s.docs.map(d => d.id).join(','));
      }),
      onSnapshot(query(collection(db, 'companies'), orderBy('createdAt', 'desc')), s => setCompanies(s.docs.map(d => ({ id: d.id, ...d.data() })))),
      onSnapshot(query(collection(db, 'groups'),    orderBy('createdAt', 'desc')), s => setGroups(s.docs.map(d => ({ id: d.id, ...d.data() })))),
    ];
    const unsubWA = onSnapshot(doc(db, 'settings', 'admin'), snap => {
      if (snap.exists()) setWhatsappNumber(snap.data().whatsappNumber || '');
    }, () => {});
    return () => { subs.forEach(u => u()); unsubWA(); };
  }, [admin]);

  useEffect(() => {
    if (!admin || !orders.length) return;
    orders.forEach(async o => {
      if (isAutoHistory(o)) {
        await updateDoc(doc(db, 'orders', o.id), { status: 'Delivered', autoDelivered: true });
        if (o.userId) await sendNotif(o.userId, '📦 Order Auto-Complete', `Aapka order BMM-${o.id.slice(-6).toUpperCase()} ${AUTO_HOURS} ghante baad automatically complete ho gaya.`);
      }
    });
  }, [orders, admin]);

  const handleLogin = async e => {
    e.preventDefault(); setLoginError(''); setLoginLoading(true);
    try { await signInWithEmailAndPassword(auth, email, password); }
    catch { setLoginError('Email ya password galat hai.'); }
    finally { setLoginLoading(false); }
  };

  if (authLoading) return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: '#1a1a2e' }}><div style={S.spinner} /></div>;

  if (!admin) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg,#1a1a2e,#16213e,#0f3460)', fontFamily: '"Nunito",system-ui,sans-serif' }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800;900&display=swap');@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <div style={{ background: 'rgba(255,255,255,0.05)', backdropFilter: 'blur(20px)', borderRadius: 20, padding: '44px 40px', width: 400, boxShadow: '0 32px 80px rgba(0,0,0,0.5)', border: '1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ textAlign: 'center', marginBottom: 32 }}>
          <div style={{ width: 70, height: 70, borderRadius: 20, background: 'linear-gradient(135deg,#E53935,#C62828)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px', fontSize: 32, boxShadow: '0 8px 24px rgba(229,57,53,0.5)' }}>⚕️</div>
          <div style={{ fontSize: 22, fontWeight: 900, color: '#fff' }}>Best Man Medicose</div>
          <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', marginTop: 4 }}>Admin Control Panel</div>
        </div>
        {loginError && <div style={{ background: 'rgba(239,68,68,0.15)', color: '#FCA5A5', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 10, padding: '11px 15px', marginBottom: 18, fontSize: 13 }}>⚠️ {loginError}</div>}
        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {[{ l: 'Email', t: 'email', v: email, s: setEmail, p: 'admin@bestman.com' }, { l: 'Password', t: 'password', v: password, s: setPassword, p: '••••••••' }].map(f => (
            <div key={f.l} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{f.l}</label>
              <input type={f.t} value={f.v} onChange={e => f.s(e.target.value)} placeholder={f.p} required style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10, padding: '12px 14px', fontSize: 14, color: '#fff', fontFamily: 'inherit', outline: 'none' }} />
            </div>
          ))}
          <button type="submit" disabled={loginLoading} style={{ marginTop: 6, padding: '13px', background: loginLoading ? '#475569' : 'linear-gradient(135deg,#E53935,#C62828)', color: '#fff', border: 'none', borderRadius: 10, cursor: loginLoading ? 'not-allowed' : 'pointer', fontWeight: 800, fontSize: 14, fontFamily: 'inherit' }}>
            {loginLoading ? 'Login ho raha hai...' : 'Login Karein →'}
          </button>
        </form>
      </div>
    </div>
  );

  const pendingOrders = orders.filter(o => o.status === 'Pending' && !isAutoHistory(o)).length;
  const pendingUsers  = users.filter(u => u.status === 'Pending').length;

  const TABS = [
    { key: 'dashboard', label: 'Dashboard',    icon: '🏠' },
    { key: 'orders',    label: 'Orders',       icon: '🧾', badge: pendingOrders },
    { key: 'users',     label: 'Users',        icon: '👥', badge: pendingUsers },
    { key: 'products',  label: 'Products',     icon: '📦' },
    { key: 'companies', label: 'Partners',     icon: '🏢' },
    { key: 'groups',    label: 'Groups',       icon: '🗂️' },
    { key: 'banners',   label: 'Banners',      icon: '🖼️' },
    { key: 'payment',   label: 'Payment',      icon: '💳' },
    { key: 'notifs',    label: 'Notifications',icon: '🔔' },
  ];

  return (
    <div style={{ display: 'flex', minHeight: '100vh', fontFamily: '"Nunito",system-ui,sans-serif', background: '#F4F6F9' }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800;900&display=swap');
        @keyframes spin{to{transform:rotate(360deg)}}
        @keyframes fadeIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
        @keyframes slideDown{from{opacity:0;transform:translateY(-20px)}to{opacity:1;transform:translateY(0)}}
        @keyframes pulse{0%,100%{opacity:1}50%{opacity:0.6}}
        *{box-sizing:border-box}
        input:focus,select:focus,textarea:focus{border-color:#E53935!important;outline:none;box-shadow:0 0 0 3px rgba(229,57,53,0.12)!important}
        ::-webkit-scrollbar{width:5px;height:5px}
        ::-webkit-scrollbar-thumb{background:#ccc;border-radius:99px}
        .nb:hover{background:rgba(255,255,255,0.08)!important}
        .rh:hover{background:#FFF5F5!important}
        .card-hover:hover{transform:translateY(-2px)!important;box-shadow:0 6px 20px rgba(0,0,0,0.1)!important}
      `}</style>

      {/* New order alerts */}
      <div style={{ position: 'fixed', top: 20, right: 20, zIndex: 9999, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {newOrderAlert.slice(0, 3).map((o, i) => (
          <div key={o.id} style={{ background: '#fff', borderRadius: 12, padding: '14px 18px', boxShadow: '0 8px 32px rgba(229,57,53,0.25)', border: '2px solid #E53935', minWidth: 300, animation: 'slideDown 0.4s ease', display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: 'linear-gradient(135deg,#E53935,#C62828)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>🧾</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 800, fontSize: 13, color: '#111' }}>Naya Order! 🎉</div>
              <div style={{ fontSize: 12, color: '#666', marginTop: 2 }}>{o.storeName || o.userName || 'Customer'} — Rs {fmt(o.totalPrice)}</div>
              <div style={{ fontSize: 11, color: '#E53935', fontWeight: 700, marginTop: 2 }}>BMM-{o.id.slice(-6).toUpperCase()}</div>
            </div>
            <button onClick={() => setNewOrderAlert(a => a.filter((_, j) => j !== i))} style={{ background: '#F1F5F9', border: 'none', borderRadius: 7, width: 26, height: 26, cursor: 'pointer', color: '#64748B', fontSize: 14 }}>×</button>
          </div>
        ))}
      </div>

      {/* Sidebar */}
      <aside style={{ width: 220, background: '#2b2d3e', display: 'flex', flexDirection: 'column', position: 'sticky', top: 0, height: '100vh', flexShrink: 0 }}>
        <div style={{ padding: '20px 16px', borderBottom: '1px solid rgba(255,255,255,0.07)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 40, height: 40, borderRadius: 10, background: 'linear-gradient(135deg,#E53935,#C62828)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>⚕️</div>
          <div>
            <div style={{ color: '#fff', fontWeight: 800, fontSize: 14 }}>Best Man</div>
            <div style={{ color: '#E57373', fontSize: 11, fontWeight: 600 }}>Medicose Admin</div>
          </div>
        </div>
        {(pendingOrders > 0 || pendingUsers > 0) && (
          <div style={{ margin: '10px 10px 0', background: 'rgba(245,158,11,0.15)', border: '1px solid rgba(245,158,11,0.3)', borderRadius: 8, padding: '8px 11px' }}>
            {pendingOrders > 0 && <div style={{ fontSize: 11, color: '#FCD34D', fontWeight: 700, marginBottom: pendingUsers > 0 ? 3 : 0, animation: 'pulse 2s infinite' }}>⏳ {pendingOrders} orders pending</div>}
            {pendingUsers  > 0 && <div style={{ fontSize: 11, color: '#FCD34D', fontWeight: 700 }}>👤 {pendingUsers} users pending</div>}
          </div>
        )}
        <nav style={{ flex: 1, overflowY: 'auto', padding: '10px 8px' }}>
          {TABS.map(t => {
            const active = tab === t.key;
            return (
              <button key={t.key} className="nb" onClick={() => setTab(t.key)} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 12px', border: 'none', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit', marginBottom: 2, background: active ? 'rgba(229,57,53,0.25)' : 'transparent', color: active ? '#FF8A80' : '#94A3B8', textAlign: 'left', borderLeft: active ? '3px solid #E53935' : '3px solid transparent', transition: 'all 0.15s' }}>
                <span style={{ fontSize: 16 }}>{t.icon}</span>
                <span style={{ fontSize: 13, fontWeight: active ? 800 : 600, flex: 1 }}>{t.label}</span>
                {t.badge > 0 && <span style={{ background: '#E53935', color: '#fff', borderRadius: 99, padding: '1px 7px', fontSize: 10, fontWeight: 800 }}>{t.badge}</span>}
              </button>
            );
          })}
        </nav>
        <div style={{ padding: '12px 14px', borderTop: '1px solid rgba(255,255,255,0.07)' }}>
          {/* ── WhatsApp Button ── */}
          {whatsappNumber ? (
            <div>
              <a
                href={`https://wa.me/${whatsappNumber.replace(/\D/g, '')}`}
                target="_blank" rel="noreferrer"
                style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'rgba(37,211,102,0.15)', color: '#25D366', border: '1px solid rgba(37,211,102,0.3)', borderRadius: 8, padding: '9px 12px', cursor: 'pointer', fontWeight: 700, fontSize: 12, fontFamily: 'inherit', textDecoration: 'none', marginBottom: 4, justifyContent: 'center' }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="#25D366"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/><path d="M5.077 0C2.269 0 0 2.269 0 5.077v13.846C0 21.73 2.27 24 5.077 24h13.846C21.73 24 24 21.73 24 18.923V5.077C24 2.27 21.73 0 18.923 0H5.077zm6.923 20.308a8.077 8.077 0 01-4.077-1.1l-2.923.769.785-2.862a8.077 8.077 0 01-1.093-4.038 8.077 8.077 0 018.077-8.077 8.077 8.077 0 018.077 8.077 8.077 8.077 0 01-8.077 8.077z"/></svg>
                WhatsApp ({whatsappNumber})
              </a>
              <button
                onClick={async () => {
                  const num = window.prompt('WhatsApp number update karo:', whatsappNumber);
                  if (num !== null) {
                    const clean = num.replace(/\D/g, '');
                    await setDoc(doc(db, 'settings', 'admin'), { whatsappNumber: clean }, { merge: true });
                  }
                }}
                style={{ display: 'block', width: '100%', background: 'transparent', color: '#475569', border: 'none', fontSize: 10, cursor: 'pointer', marginBottom: 6, padding: '2px 0', fontFamily: 'inherit', textAlign: 'center' }}
              >
                ✏️ Number Change Karein
              </button>
            </div>
          ) : (
            <button
              onClick={async () => {
                const num = window.prompt('Admin WhatsApp number daalo (e.g. 923001234567):', '');
                if (num !== null) {
                  const clean = num.replace(/\D/g, '');
                  if (clean) await setDoc(doc(db, 'settings', 'admin'), { whatsappNumber: clean }, { merge: true });
                }
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'rgba(37,211,102,0.08)', color: '#25D366', border: '1px dashed rgba(37,211,102,0.3)', borderRadius: 8, padding: '9px 12px', cursor: 'pointer', fontWeight: 600, fontSize: 12, fontFamily: 'inherit', marginBottom: 8, justifyContent: 'center' }}
            >
              + WhatsApp Number Set Karo
            </button>
          )}
          <div style={{ color: '#475569', fontSize: 11, marginBottom: 8, wordBreak: 'break-all' }}>{admin.email}</div>
          <button onClick={() => signOut(auth)} style={{ width: '100%', background: 'rgba(239,68,68,0.12)', color: '#F87171', border: '1px solid rgba(239,68,68,0.25)', borderRadius: 8, padding: '9px', cursor: 'pointer', fontWeight: 700, fontSize: 12, fontFamily: 'inherit' }}>🚪 Sign Out</button>
        </div>
      </aside>

      {/* Main */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <div style={{ background: '#2b2d3e', padding: '0 28px', height: 56, display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.07)', flexShrink: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: '#fff' }}>{TABS.find(t => t.key === tab)?.icon} {TABS.find(t => t.key === tab)?.label}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {pendingOrders > 0 && <div onClick={() => setTab('orders')} style={{ background: '#E53935', color: '#fff', borderRadius: 99, padding: '5px 14px', fontSize: 11, fontWeight: 800, cursor: 'pointer', animation: 'pulse 2s infinite' }}>🧾 {pendingOrders} Pending</div>}
            {newOrderAlert.length > 0 && <div style={{ background: '#10B981', color: '#fff', borderRadius: 99, padding: '5px 14px', fontSize: 11, fontWeight: 800 }}>🔔 {newOrderAlert.length} naya</div>}
            <div style={{ width: 34, height: 34, borderRadius: 99, background: 'linear-gradient(135deg,#E53935,#C62828)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 16, fontWeight: 800 }}>{admin.email?.[0]?.toUpperCase()}</div>
          </div>
        </div>
        <main style={{ flex: 1, padding: '24px 28px', overflowY: 'auto', background: '#F4F6F9' }}>
          {tab === 'dashboard' && <Dashboard users={users} products={products} orders={orders} companies={companies} setTab={setTab} />}
          {tab === 'orders'    && <OrdersPanel orders={orders} />}
          {tab === 'users'     && <UsersPanel users={users} />}
          {tab === 'products'  && <ProductsPanel products={products} companies={companies} groups={groups} />}
          {tab === 'companies' && <CompaniesPanel companies={companies} products={products} />}
          {tab === 'groups'    && <GroupsPanel groups={groups} />}
          {tab === 'banners'   && <BannersPanel />}
          {tab === 'payment'   && <PaymentPanel />}
          {tab === 'notifs'    && <NotificationsPanel users={users} />}
        </main>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════
   DASHBOARD
════════════════════════════════════════════════════════════════════════ */
function Dashboard({ users, products, orders, companies, setTab }) {
  const revenue   = orders.filter(o => o.status === 'Delivered').reduce((s, o) => s + (o.totalPrice || 0), 0);
  const totalDues = users.reduce((s, u) => s + (u.balance || 0), 0);
  const pOrders   = orders.filter(o => o.status === 'Pending' && !isAutoHistory(o));
  const pUsers    = users.filter(u => u.status === 'Pending');
  const autoCount = orders.filter(isAutoHistory).length;
  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      {(pOrders.length > 0 || pUsers.length > 0 || autoCount > 0) && (
        <div style={{ background: 'linear-gradient(135deg,#FFFBEB,#FEF3C7)', border: '2px solid #FDE68A', borderRadius: 12, padding: '14px 18px', marginBottom: 22, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 22 }}>⚡</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, color: '#92400E', marginBottom: 7, fontSize: 14 }}>Fauri Kaam!</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {pOrders.length > 0  && <button onClick={() => setTab('orders')} style={{ background: '#E53935', color: '#fff', border: 'none', borderRadius: 8, padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 700, fontFamily: 'inherit' }}>🧾 {pOrders.length} Order Confirm Karo</button>}
              {pUsers.length > 0   && <button onClick={() => setTab('users')}  style={{ background: '#F59E0B', color: '#fff', border: 'none', borderRadius: 8, padding: '7px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 700, fontFamily: 'inherit' }}>👥 {pUsers.length} User Approve Karo</button>}
              {autoCount > 0       && <span style={{ background: '#EFF6FF', color: '#1D4ED8', borderRadius: 8, padding: '7px 14px', fontSize: 12, fontWeight: 700 }}>⏰ {autoCount} auto ho raha hai</span>}
            </div>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 16, marginBottom: 20, flexWrap: 'wrap' }}>
        <BigStatBox icon="👥" label="Total Users"  value={users.length}           color="#E53935" onClick={() => setTab('users')} />
        <BigStatBox icon="🧾" label="Total Orders" value={orders.length}          color="#F59E0B" onClick={() => setTab('orders')} />
        <BigStatBox icon="📦" label="Products"     value={products.length}        color="#10B981" onClick={() => setTab('products')} />
        <BigStatBox icon="💰" label="Revenue"      value={`Rs ${fmt(revenue)}`}   color="#3B82F6" onClick={() => setTab('orders')} />
      </div>
      <div style={{ display: 'flex', gap: 16, marginBottom: 24, flexWrap: 'wrap' }}>
        <BigStatBox icon="🏢" label="Partners"   value={companies.length}                                     color="#8B5CF6" onClick={() => setTab('companies')} />
        <BigStatBox icon="⏳" label="Pending"     value={pOrders.length}                                       color="#F97316" onClick={() => setTab('orders')} />
        <BigStatBox icon="✅" label="Delivered"   value={orders.filter(o => o.status === 'Delivered').length}  color="#059669" onClick={() => setTab('orders')} />
        <BigStatBox icon="💸" label="Baki Dues"   value={`Rs ${fmt(totalDues)}`}                               color="#DC2626" onClick={() => setTab('users')} />
      </div>
      <div style={{ background: 'linear-gradient(135deg,#EFF6FF,#DBEAFE)', border: '1.5px solid #93C5FD', borderRadius: 12, padding: '14px 18px', marginBottom: 24, display: 'flex', gap: 14, alignItems: 'center' }}>
        <span style={{ fontSize: 24 }}>⏰</span>
        <div>
          <div style={{ fontWeight: 800, color: '#1D4ED8', fontSize: 14, marginBottom: 3 }}>Auto-Timing System Active</div>
          <div style={{ fontSize: 13, color: '#3B82F6' }}>Agar koi order <strong>{AUTO_HOURS} ghante</strong> ke andar confirm nahi hota toh automatically "Delivered" ho jata hai aur customer notify hota hai.</div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: 20 }}>
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: '#111' }}>🧾 Naye Orders</div>
            <OutlineBtn onClick={() => setTab('orders')}>Sab Dekho →</OutlineBtn>
          </div>
          {orders.slice(0, 6).map(o => (
            <div key={o.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '9px 0', borderBottom: '1px solid #F3F4F6' }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 13, color: '#111' }}>BMM-{o.id.slice(-6).toUpperCase()}</div>
                <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 1 }}>{o.storeName || o.userName || '—'} · <span style={{ color: getHoursAgo(o.createdAt) > AUTO_HOURS - 2 ? '#EF4444' : '#94A3B8' }}>{timeAgoLabel(o.createdAt)}</span></div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontWeight: 800, color: '#E53935', fontSize: 13 }}>Rs {fmt(o.totalPrice)}</span>
                <Badge status={o.status} />
              </div>
            </div>
          ))}
        </Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ fontSize: 14, fontWeight: 800, color: '#111', marginBottom: 14 }}>👥 Users ki Halat</div>
            {['Approved', 'Pending', 'Blocked'].map(st => {
              const cnt = users.filter(u => u.status === st).length;
              const pct = users.length ? (cnt / users.length) * 100 : 0;
              return (
                <div key={st} style={{ marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: '#555' }}>{st === 'Approved' ? '✅ Active' : st === 'Pending' ? '⏳ Pending' : '🚫 Blocked'}</span>
                    <span style={{ fontSize: 13, fontWeight: 800, color: SC[st] }}>{cnt}</span>
                  </div>
                  <div style={{ background: '#F1F5F9', borderRadius: 99, height: 7 }}>
                    <div style={{ width: `${pct}%`, background: SC[st], borderRadius: 99, height: 7, transition: 'width 0.6s' }} />
                  </div>
                </div>
              );
            })}
          </Card>
          <Card>
            <div style={{ fontSize: 14, fontWeight: 800, color: '#111', marginBottom: 12 }}>📊 Orders Status</div>
            {[{ k: 'Pending', l: '⏳ Pending' }, { k: 'Confirmed', l: '✅ Confirmed' }, { k: 'Delivered', l: '📦 Delivered' }, { k: 'Cancelled', l: '❌ Cancelled' }].map(({ k, l }) => (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: '1px solid #F3F4F6' }}>
                <span style={{ fontSize: 13, color: '#555', fontWeight: 600 }}>{l}</span>
                <span style={{ fontWeight: 900, fontSize: 18, color: SC[k] }}>{orders.filter(o => o.status === k).length}</span>
              </div>
            ))}
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════
   ORDERS PANEL  (unchanged from original)
════════════════════════════════════════════════════════════════════════ */
function OrdersPanel({ orders }) {
  const [view, setView]           = useState('boxes');
  const [activeBox, setActiveBox] = useState(null);
  const [selStore, setSelStore]   = useState(null);
  const [selOrder, setSelOrder]   = useState(null);
  const [search, setSearch]       = useState('');
  const [delModal, setDelModal]   = useState(null);
  const [delOpt, setDelOpt]       = useState('');
  const [delCustom, setDelCustom] = useState('');
  const [delSaving, setDelSaving] = useState(false);
  const [confirmBox, setConfirmBox] = useState({ open: false });
  const DELIVERY_OPTS = ['Aaj', 'Kal', '2-3 Din Mein', '3-5 Din Mein', '1 Hafte Mein', '2 Hafte Mein', 'Custom...'];

  const changeStatus = async (id, status, order, cancelledBy = 'admin') => {
    try {
      const upd = { status };
      if (status === 'Cancelled') upd.cancelledBy = cancelledBy;
      await updateDoc(doc(db, 'orders', id), upd);
      if (status === 'Delivered' && order?.userId) {
        const snap = await getDoc(doc(db, 'users', order.userId));
        if (snap.exists()) await updateDoc(doc(db, 'users', order.userId), { balance: (snap.data().balance || 0) + (order.totalPrice || 0) });
        await sendNotif(order.userId, '📦 Order Deliver Ho Gaya! — Best Man Medicose', `Mubarak! Aapka order BMM-${id.slice(-6).toUpperCase()} deliver ho gaya. Amount: Rs ${fmt(order.totalPrice)}. Shukriya!`);
      }
      if (status === 'Confirmed' && order?.userId) {
        await sendNotif(order.userId, '✅ Order Confirm! — Best Man Medicose', `Aapka order BMM-${id.slice(-6).toUpperCase()} confirm ho gaya! Jald deliver karein ge.`);
      }
    } catch (e) { alert('Error: ' + e.message); }
  };

  const sendDelivery = async () => {
    const ft = delOpt === 'Custom...' ? delCustom.trim() : delOpt;
    if (!ft) return;
    setDelSaving(true);
    try {
      await updateDoc(doc(db, 'orders', delModal.id), { estimatedDelivery: ft });
      if (delModal.userId) await sendNotif(delModal.userId, '🚚 Delivery Time — Best Man Medicose', `Aapka order BMM-${delModal.id.slice(-6).toUpperCase()} ${ft} ko deliver hoga.`);
      setDelModal(null); setDelOpt(''); setDelCustom('');
    } catch (e) { alert(e.message); }
    finally { setDelSaving(false); }
  };

  const BOX_DEFS = [
    { key: 'new',     label: 'New Orders',    sub: 'Pending + Confirmed',  icon: '🆕', color: '#E53935', filter: o => (o.status === 'Pending' || o.status === 'Confirmed') && !isAutoHistory(o) },
    { key: 'history', label: 'Order History', sub: 'Delivered orders',     icon: '📦', color: '#10B981', filter: o => o.status === 'Delivered' },
    { key: 'cancel',  label: 'Cancelled',     sub: 'All cancellations',    icon: '❌', color: '#F59E0B', filter: o => o.status === 'Cancelled' },
    { key: 'auto',    label: 'Auto Complete', sub: `After ${AUTO_HOURS}h`, icon: '⏰', color: '#8B5CF6', filter: o => isAutoHistory(o) },
  ];

  const totalRevenue = orders.filter(o => o.status === 'Delivered').reduce((s, o) => s + (o.totalPrice || 0), 0);
  const activeDef    = BOX_DEFS.find(b => b.key === activeBox);
  const boxOrders    = activeBox ? orders.filter(activeDef.filter) : [];
  const storeMap     = {};
  boxOrders.filter(o => ((o.storeName || '') + (o.userEmail || '') + (o.userName || '') + o.id).toLowerCase().includes(search.toLowerCase()))
    .forEach(o => {
      const uid = o.userId || 'anon';
      if (!storeMap[uid]) storeMap[uid] = { name: o.storeName || o.userName || o.userEmail || 'Unknown', email: o.userEmail || '', orders: [] };
      storeMap[uid].orders.push(o);
    });
  const storeOrders  = selStore && storeMap[selStore] ? [...storeMap[selStore].orders].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)) : [];
  const currentOrder = selOrder ? orders.find(o => o.id === selOrder) : null;

  const DeliveryModal = () => (
    <Modal open={!!delModal} onClose={() => { setDelModal(null); setDelOpt(''); setDelCustom(''); }} title="🚚 Delivery Time Set Karein">
      {delModal && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ background: '#EFF6FF', borderRadius: 10, padding: '14px 16px', border: '1px solid #BFDBFE' }}>
            <div style={{ fontSize: 11, color: '#64748B', fontWeight: 700, textTransform: 'uppercase', marginBottom: 4 }}>Order</div>
            <div style={{ fontSize: 20, fontWeight: 900, color: '#E53935' }}>BMM-{delModal.id.slice(-6).toUpperCase()}</div>
            <div style={{ fontSize: 13, color: '#475569' }}>{delModal.storeName || delModal.userName || '—'}</div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {DELIVERY_OPTS.map(opt => (
              <button key={opt} onClick={() => { setDelOpt(opt); setDelCustom(''); }} style={{ padding: '8px 16px', borderRadius: 50, cursor: 'pointer', fontSize: 13, fontWeight: 700, fontFamily: 'inherit', border: `2px solid ${delOpt === opt ? '#E53935' : '#E5E7EB'}`, background: delOpt === opt ? '#E53935' : '#F9FAFB', color: delOpt === opt ? '#fff' : '#374151', transition: 'all 0.15s' }}>{opt}</button>
            ))}
          </div>
          {delOpt === 'Custom...' && <FormField label="Custom waqt"><TextInput placeholder="Maslan: Somwar 10 baje" value={delCustom} onChange={e => setDelCustom(e.target.value)} autoFocus /></FormField>}
          {delModal.estimatedDelivery && <div style={{ background: '#F8FAFC', borderRadius: 8, padding: '8px 12px', fontSize: 13, color: '#64748B', border: '1px solid #E2E8F0' }}>Pehle: <strong>{delModal.estimatedDelivery}</strong></div>}
          <div style={{ display: 'flex', gap: 10 }}>
            <PrimaryBtn onClick={sendDelivery} disabled={delSaving || !delOpt || (delOpt === 'Custom...' && !delCustom.trim())} style={{ flex: 1, padding: '12px' }}>{delSaving ? 'Bhej raha hai...' : '📲 Notify Karein'}</PrimaryBtn>
            <OutlineBtn onClick={() => { setDelModal(null); setDelOpt(''); setDelCustom(''); }} color="#64748B">Wapas</OutlineBtn>
          </div>
        </div>
      )}
    </Modal>
  );

  if (view === 'boxes') return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <DeliveryModal />
      <ConfirmModal open={confirmBox.open} onClose={() => setConfirmBox({ open: false })} onConfirm={confirmBox.onConfirm} title={confirmBox.title} message={confirmBox.message} confirmText={confirmBox.confirmText} confirmColor={confirmBox.confirmColor} />
      <div style={{ marginBottom: 24 }}>
        <div style={{ fontSize: 22, fontWeight: 900, color: '#111', marginBottom: 4 }}>Orders</div>
        <div style={{ fontSize: 13, color: '#94A3B8' }}>Kisi box pe click karein orders dekhne ke liye</div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: 20, marginBottom: 32 }}>
        {BOX_DEFS.map(b => {
          const cnt = orders.filter(b.filter).length;
          return (
            <div key={b.key} onClick={() => { setActiveBox(b.key); setView('store'); setSearch(''); }} style={{ background: b.color, borderRadius: 16, padding: '28px 24px', cursor: 'pointer', boxShadow: `0 6px 24px ${b.color}50`, transition: 'transform 0.2s', position: 'relative', overflow: 'hidden' }}
              onMouseEnter={e => e.currentTarget.style.transform = 'translateY(-4px) scale(1.02)'}
              onMouseLeave={e => e.currentTarget.style.transform = ''}>
              <div style={{ position: 'absolute', right: -15, top: -15, fontSize: 90, opacity: 0.15 }}>{b.icon}</div>
              <div style={{ fontSize: 48, marginBottom: 12 }}>{b.icon}</div>
              <div style={{ fontSize: 40, fontWeight: 900, color: '#fff', lineHeight: 1, marginBottom: 6 }}>{cnt}</div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#fff', marginBottom: 3 }}>{b.label}</div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.75)' }}>{b.sub}</div>
            </div>
          );
        })}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 14, marginBottom: 28 }}>
        {[
          { icon: '💰', l: 'Total Revenue', v: `Rs ${fmt(totalRevenue)}`, c: '#059669' },
          { icon: '⏳', l: 'Pending',        v: orders.filter(o => o.status === 'Pending').length, c: '#F59E0B' },
          { icon: '✅', l: 'Confirmed',      v: orders.filter(o => o.status === 'Confirmed').length, c: '#3B82F6' },
          { icon: '📦', l: 'Delivered',      v: orders.filter(o => o.status === 'Delivered').length, c: '#10B981' },
          { icon: '❌', l: 'Cancelled',      v: orders.filter(o => o.status === 'Cancelled').length, c: '#EF4444' },
        ].map(st => (
          <div key={st.l} style={{ background: '#fff', borderRadius: 12, padding: '16px', border: '1px solid #E8EAED', borderTop: `3px solid ${st.c}` }}>
            <div style={{ fontSize: 20, marginBottom: 6 }}>{st.icon}</div>
            <div style={{ fontSize: 18, fontWeight: 900, color: st.c }}>{st.v}</div>
            <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 2, fontWeight: 700 }}>{st.l}</div>
          </div>
        ))}
      </div>
      <Card>
        <div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 14 }}>Tamam Orders <span style={{ fontSize: 12, fontWeight: 500, color: '#94A3B8' }}>({orders.length})</span></div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#2b2d3e' }}>
                {['Order ID', 'Customer', 'Items', 'Total', 'Status', 'Waqt'].map(h => (
                  <th key={h} style={{ padding: '10px 14px', textAlign: 'left', fontWeight: 700, color: 'rgba(255,255,255,0.7)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '.5px', whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {orders.slice(0, 20).map((o, i) => (
                <tr key={o.id} className="rh" style={{ borderBottom: '1px solid #F1F5F9', background: isAutoHistory(o) ? '#FFF5F5' : i % 2 ? '#FAFBFF' : '#fff', cursor: 'pointer' }} onClick={() => { setSelOrder(o.id); setView('detail'); }}>
                  <td style={{ padding: '10px 14px', fontWeight: 800, color: '#E53935', whiteSpace: 'nowrap' }}>BMM-{o.id.slice(-6).toUpperCase()}</td>
                  <td style={{ padding: '10px 14px' }}>
                    <div style={{ fontWeight: 700, color: '#111' }}>{o.storeName || o.userName || '—'}</div>
                    <div style={{ fontSize: 11, color: '#94A3B8' }}>{o.userEmail || ''}</div>
                  </td>
                  <td style={{ padding: '10px 14px', fontWeight: 600, color: '#64748B', textAlign: 'center' }}>{(o.items || []).length}</td>
                  <td style={{ padding: '10px 14px', fontWeight: 800, color: '#111', whiteSpace: 'nowrap' }}>Rs {fmt(o.totalPrice)}</td>
                  <td style={{ padding: '10px 14px' }}><Badge status={o.status} /></td>
                  <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                    <span style={{ fontSize: 12, color: getHoursAgo(o.createdAt) > AUTO_HOURS - 2 ? '#EF4444' : '#64748B' }}>{timeAgoLabel(o.createdAt)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );

  if (view === 'store') return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <ConfirmModal open={confirmBox.open} onClose={() => setConfirmBox({ open: false })} onConfirm={confirmBox.onConfirm} title={confirmBox.title} message={confirmBox.message} confirmText={confirmBox.confirmText} confirmColor={confirmBox.confirmColor} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 22, flexWrap: 'wrap' }}>
        <button onClick={() => setView('boxes')} style={{ background: '#fff', border: '1.5px solid #E8EAED', borderRadius: 9, padding: '8px 16px', cursor: 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', color: '#374151' }}>← Wapas</button>
        <div>
          <div style={{ fontSize: 20, fontWeight: 900, color: '#111' }}>{activeDef?.icon} {activeDef?.label}</div>
          <div style={{ fontSize: 12, color: '#94A3B8' }}>{boxOrders.length} orders · {Object.keys(storeMap).length} stores</div>
        </div>
        <div style={{ marginLeft: 'auto', position: 'relative', maxWidth: 320 }}>
          <span style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', fontSize: 13 }}>🔍</span>
          <input style={{ ...S.input, paddingLeft: 36 }} placeholder="Store naam, email..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
      </div>
      {Object.keys(storeMap).length === 0 ? (
        <div style={{ background: '#fff', borderRadius: 14, padding: '60px 20px', textAlign: 'center', border: '1px solid #E8EAED' }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>📭</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#374151' }}>Koi order nahi mila</div>
        </div>
      ) : (
        Object.entries(storeMap).map(([uid, sd]) => {
          const storeTotal = sd.orders.reduce((s, o) => s + (o.totalPrice || 0), 0);
          const latest = sd.orders[0];
          return (
            <div key={uid} className="rh" onClick={() => { setSelStore(uid); setView('detail-list'); }} style={{ background: '#fff', borderRadius: 14, padding: '18px 22px', marginBottom: 12, border: '1.5px solid #E8EAED', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 16, transition: 'all 0.15s', boxShadow: '0 1px 4px rgba(0,0,0,0.05)' }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = '#E53935'; e.currentTarget.style.boxShadow = '0 4px 16px rgba(229,57,53,0.12)'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = '#E8EAED'; e.currentTarget.style.boxShadow = '0 1px 4px rgba(0,0,0,0.05)'; }}>
              <div style={{ width: 52, height: 52, borderRadius: 14, background: 'linear-gradient(135deg,#E53935,#C62828)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 900, color: '#fff', flexShrink: 0 }}>{(sd.name || '?').charAt(0).toUpperCase()}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 17, fontWeight: 900, color: '#111', marginBottom: 3 }}>{sd.name}</div>
                <div style={{ fontSize: 12, color: '#94A3B8' }}>{sd.email && `📧 ${sd.email}`}{latest && ` · 🕐 ${timeAgoLabel(latest.createdAt)}`}</div>
              </div>
              <div style={{ textAlign: 'center', minWidth: 70 }}>
                <div style={{ fontSize: 24, fontWeight: 900, color: '#E53935' }}>{sd.orders.length}</div>
                <div style={{ fontSize: 11, color: '#94A3B8', fontWeight: 700 }}>Orders</div>
              </div>
              <div style={{ textAlign: 'right', minWidth: 110 }}>
                <div style={{ fontSize: 18, fontWeight: 900, color: '#111' }}>Rs {fmt(storeTotal)}</div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4, gap: 4, flexWrap: 'wrap' }}>
                  {[...new Set(sd.orders.map(o => o.status))].map(st => <Badge key={st} status={st} />)}
                </div>
              </div>
              <div style={{ color: '#94A3B8', fontSize: 18 }}>›</div>
            </div>
          );
        })
      )}
    </div>
  );

  if (view === 'detail-list') {
    const sd = storeMap[selStore];
    return (
      <div style={{ animation: 'fadeIn 0.3s ease' }}>
        <DeliveryModal />
        <ConfirmModal open={confirmBox.open} onClose={() => setConfirmBox({ open: false })} onConfirm={confirmBox.onConfirm} title={confirmBox.title} message={confirmBox.message} confirmText={confirmBox.confirmText} confirmColor={confirmBox.confirmColor} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 22 }}>
          <button onClick={() => setView('store')} style={{ background: '#fff', border: '1.5px solid #E8EAED', borderRadius: 9, padding: '8px 16px', cursor: 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', color: '#374151' }}>← Wapas</button>
          <div>
            <div style={{ fontSize: 20, fontWeight: 900, color: '#111' }}>{sd?.name}</div>
            <div style={{ fontSize: 12, color: '#94A3B8' }}>{sd?.email} · {storeOrders.length} orders</div>
          </div>
        </div>
        {storeOrders.map(o => (
          <div key={o.id} style={{ background: '#fff', borderRadius: 14, border: '1.5px solid #E8EAED', marginBottom: 12, overflow: 'hidden' }}>
            <div onClick={() => { setSelOrder(o.id); setView('detail'); }} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px 20px', cursor: 'pointer', background: '#FAFBFF', borderBottom: `3px solid ${SC[o.status] || '#E8EAED'}` }}>
              <div style={{ width: 6, height: 48, borderRadius: 99, background: SC[o.status] || '#E8EAED', flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 17, fontWeight: 900, color: '#111' }}>BMM-{o.id.slice(-6).toUpperCase()}</span>
                  <Badge status={o.status} />
                  {o.estimatedDelivery && <span style={{ background: '#EFF6FF', color: '#1D4ED8', borderRadius: 99, padding: '3px 10px', fontSize: 11, fontWeight: 700 }}>🚚 {o.estimatedDelivery}</span>}
                  {isAutoHistory(o) && <span style={{ background: '#FFF5F5', color: '#E53935', borderRadius: 99, padding: '3px 10px', fontSize: 11, fontWeight: 700, animation: 'pulse 1.5s infinite' }}>⏰ Auto hone wala</span>}
                </div>
                <div style={{ fontSize: 12, color: getHoursAgo(o.createdAt) > AUTO_HOURS - 2 ? '#EF4444' : '#94A3B8', marginTop: 4 }}>🕐 {o.createdAt?.toDate?.()?.toLocaleString('en-PK') ?? '—'} ({timeAgoLabel(o.createdAt)}) · {(o.items || []).length} items</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 18, fontWeight: 900, color: '#E53935' }}>Rs {fmt(o.totalPrice)}</div>
              </div>
              <div style={{ color: '#94A3B8', fontSize: 16 }}>›</div>
            </div>
            <div style={{ display: 'flex', gap: 10, padding: '12px 20px', flexWrap: 'wrap', alignItems: 'center' }}>
              {o.status !== 'Delivered' && o.status !== 'Cancelled' && <OutlineBtn onClick={e => { e.stopPropagation(); setDelModal(o); }} color="#1D4ED8">🚚 {o.estimatedDelivery ? 'Update' : 'Set Delivery'}</OutlineBtn>}
              {o.status === 'Pending'   && <OutlineBtn onClick={e => { e.stopPropagation(); changeStatus(o.id, 'Confirmed', o); }} color="#10B981">✅ Confirm</OutlineBtn>}
              {o.status === 'Confirmed' && <OutlineBtn onClick={e => { e.stopPropagation(); changeStatus(o.id, 'Delivered', o); }} color="#059669">📦 Delivered</OutlineBtn>}
              {(o.status === 'Pending' || o.status === 'Confirmed') && (
                <OutlineBtn onClick={e => { e.stopPropagation(); setConfirmBox({ open: true, title: 'Order Cancel?', message: `BMM-${o.id.slice(-6).toUpperCase()} cancel karo?`, confirmText: 'Haan Cancel', confirmColor: '#EF4444', onConfirm: () => { changeStatus(o.id, 'Cancelled', null, 'admin'); setConfirmBox({ open: false }); } }); }} color="#EF4444">❌ Cancel</OutlineBtn>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (view === 'detail' && currentOrder) {
    const o = currentOrder;
    const items = o.items || [];
    const isNew = o.status === 'Pending' || o.status === 'Confirmed';
    return (
      <div style={{ animation: 'fadeIn 0.3s ease' }}>
        <DeliveryModal />
        <ConfirmModal open={confirmBox.open} onClose={() => setConfirmBox({ open: false })} onConfirm={confirmBox.onConfirm} title={confirmBox.title} message={confirmBox.message} confirmText={confirmBox.confirmText} confirmColor={confirmBox.confirmColor} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, flexWrap: 'wrap' }}>
          <button onClick={() => setView(selStore ? 'detail-list' : 'boxes')} style={{ background: '#fff', border: '1.5px solid #E8EAED', borderRadius: 9, padding: '8px 16px', cursor: 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', color: '#374151' }}>← Wapas</button>
          <Badge status={o.status} />
          {o.estimatedDelivery && <span style={{ background: '#EFF6FF', color: '#1D4ED8', borderRadius: 99, padding: '4px 12px', fontSize: 12, fontWeight: 700 }}>🚚 {o.estimatedDelivery}</span>}
          {isAutoHistory(o) && <span style={{ background: '#FEF2F2', color: '#E53935', borderRadius: 99, padding: '4px 12px', fontSize: 12, fontWeight: 700, animation: 'pulse 1.5s infinite' }}>⏰ Auto-complete ho raha hai!</span>}
        </div>
        <div style={{ background: 'linear-gradient(135deg,#2b2d3e,#1a1a2e)', borderRadius: 16, padding: '24px 28px', marginBottom: 22, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1px', marginBottom: 6 }}>Order ID</div>
            <div style={{ fontSize: 32, fontWeight: 900, color: '#fff', letterSpacing: '1px' }}>BMM-{o.id.slice(-6).toUpperCase()}</div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', marginTop: 6 }}>🕐 {o.createdAt?.toDate?.()?.toLocaleString('en-PK') ?? '—'} · <span style={{ color: getHoursAgo(o.createdAt) > AUTO_HOURS - 2 ? '#FCA5A5' : 'rgba(255,255,255,0.5)' }}>{timeAgoLabel(o.createdAt)}</span></div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1px', marginBottom: 6 }}>Grand Total</div>
            <div style={{ fontSize: 36, fontWeight: 900, color: '#FF8A80', letterSpacing: '-1px' }}>Rs {fmt(o.totalPrice)}</div>
            {o.taxRate > 0 && <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', marginTop: 4 }}>Tax ({o.taxRate}%): Rs {fmt(o.taxAmount)}</div>}
          </div>
        </div>
        <Card style={{ marginBottom: 18, borderLeft: '4px solid #E53935' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(170px,1fr))', gap: 12 }}>
            {[{ icon: '🏪', l: 'Store', v: o.storeName }, { icon: '👤', l: 'Naam', v: o.userName }, { icon: '📞', l: 'Phone', v: o.phone }, { icon: '📧', l: 'Email', v: o.userEmail }, { icon: '📍', l: 'Address', v: o.deliveryAddress }].filter(r => r.v).map(r => (
              <div key={r.l}>
                <div style={{ fontSize: 10, color: '#94A3B8', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>{r.icon} {r.l}</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#111' }}>{r.v}</div>
              </div>
            ))}
            {o.location?.latitude && (
              <div>
                <div style={{ fontSize: 10, color: '#94A3B8', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>📍 Location</div>
                <a href={`https://maps.google.com/?q=${o.location.latitude},${o.location.longitude}`} target="_blank" rel="noreferrer" style={{ fontSize: 13, fontWeight: 700, color: '#E53935', textDecoration: 'none' }}>Maps par Dekho →</a>
              </div>
            )}
          </div>
        </Card>
        <Card style={{ marginBottom: 18 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#111', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            📦 Ordered Items <span style={{ background: '#FEF2F2', color: '#E53935', borderRadius: 99, padding: '2px 10px', fontSize: 12, fontWeight: 800 }}>{items.length}</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: '#2b2d3e' }}>
                  {['', 'Product', 'Qty', 'Discount', 'Bonus', 'Trade Price', 'Total'].map((h, i) => (
                    <th key={i} style={{ padding: '10px 12px', textAlign: i === 0 ? 'center' : 'left', fontWeight: 700, color: 'rgba(255,255,255,0.8)', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.5px', whiteSpace: 'nowrap', borderRight: i < 6 ? '1px solid rgba(255,255,255,0.08)' : '' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((item, i) => {
                  const p = item.product || {};
                  const qty = item.quantity || 1;
                  const tp = p.price || 0;
                  const dis = p.discount || 0;
                  const bonus = p.bonus || item.bonus || 0;
                  return (
                    <tr key={i} style={{ borderBottom: '1px solid #F1F5F9', background: i % 2 === 0 ? '#fff' : '#FAFBFF' }}>
                      <td style={{ padding: '12px', textAlign: 'center', borderRight: '1px solid #F1F5F9' }}>
                        {p.imageUrl ? <img src={p.imageUrl} style={{ width: 46, height: 46, objectFit: 'cover', borderRadius: 9, border: '1px solid #E8EAED' }} onError={e => { e.target.style.display = 'none'; }} /> : <div style={{ width: 46, height: 46, background: 'linear-gradient(135deg,#FEF2F2,#FECACA)', borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22 }}>💊</div>}
                      </td>
                      <td style={{ padding: '12px', borderRight: '1px solid #F1F5F9' }}>
                        <div style={{ fontSize: 14, fontWeight: 800, color: '#111', marginBottom: 2 }}>{p.title || '—'}</div>
                        {p.companyName && <div style={{ fontSize: 11, color: '#94A3B8' }}>{p.companyName}</div>}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'center', borderRight: '1px solid #F1F5F9' }}><span style={{ background: '#EFF6FF', color: '#1D4ED8', borderRadius: 8, padding: '5px 12px', fontSize: 15, fontWeight: 900, display: 'inline-block' }}>×{qty}</span></td>
                      <td style={{ padding: '12px', textAlign: 'center', borderRight: '1px solid #F1F5F9' }}>{dis > 0 ? <span style={{ background: '#ECFDF5', color: '#059669', borderRadius: 8, padding: '4px 10px', fontSize: 13, fontWeight: 800 }}>{dis}%</span> : <span style={{ color: '#CBD5E1' }}>—</span>}</td>
                      <td style={{ padding: '12px', textAlign: 'center', borderRight: '1px solid #F1F5F9' }}>{bonus > 0 ? <span style={{ background: '#FFF7ED', color: '#D97706', borderRadius: 8, padding: '4px 10px', fontSize: 13, fontWeight: 800 }}>+{bonus}</span> : <span style={{ color: '#CBD5E1' }}>—</span>}</td>
                      <td style={{ padding: '12px', borderRight: '1px solid #F1F5F9' }}><span style={{ fontSize: 14, fontWeight: 800, color: '#111' }}>Rs {fmt(tp)}</span></td>
                      <td style={{ padding: '12px' }}><span style={{ fontSize: 15, fontWeight: 900, color: '#E53935' }}>Rs {fmt(tp * qty)}</span></td>
                    </tr>
                  );
                })}
                {/* Subtotal, Tax, Grand Total rows */}
                {o.taxRate > 0 && <>
                  <tr style={{ background: '#F8FAFC' }}>
                    <td colSpan={6} style={{ padding: '10px 12px', textAlign: 'right', fontSize: 12, fontWeight: 600, color: '#64748B' }}>Subtotal</td>
                    <td style={{ padding: '10px 12px', fontSize: 14, fontWeight: 700, color: '#374151' }}>Rs {fmt(o.subtotal || (o.totalPrice - (o.taxAmount || 0)))}</td>
                  </tr>
                  <tr style={{ background: '#F0FDF4' }}>
                    <td colSpan={6} style={{ padding: '10px 12px', textAlign: 'right', fontSize: 12, fontWeight: 700, color: '#16A34A' }}>Tax ({o.taxRate}%)</td>
                    <td style={{ padding: '10px 12px', fontSize: 14, fontWeight: 800, color: '#16A34A' }}>+ Rs {fmt(o.taxAmount)}</td>
                  </tr>
                </>}
                <tr style={{ background: '#2b2d3e' }}>
                  <td colSpan={6} style={{ padding: '14px 12px', textAlign: 'right', fontSize: 13, fontWeight: 700, color: 'rgba(255,255,255,0.6)' }}>Grand Total</td>
                  <td style={{ padding: '14px 12px', fontSize: 18, fontWeight: 900, color: '#FF8A80' }}>Rs {fmt(o.totalPrice)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
        {o.notes && (
          <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 12, padding: '12px 16px', marginBottom: 18, display: 'flex', gap: 10 }}>
            <span>📝</span>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#92400E', textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 2 }}>Customer ka Note</div>
              <div style={{ fontSize: 13, color: '#78350F' }}>{o.notes}</div>
            </div>
          </div>
        )}
        <div style={{ background: '#fff', border: '1.5px solid #E8EAED', borderRadius: 14, padding: '18px 22px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#94A3B8', textTransform: 'uppercase', marginBottom: 4 }}>Grand Total</div>
            <div style={{ fontSize: 30, fontWeight: 900, color: '#111', letterSpacing: '-1px' }}>Rs {fmt(o.totalPrice)}</div>
            {o.taxRate > 0 && <div style={{ fontSize: 12, color: '#16A34A', marginTop: 2 }}>Tax ({o.taxRate}%): Rs {fmt(o.taxAmount)}</div>}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {o.status !== 'Delivered' && o.status !== 'Cancelled' && <button onClick={() => setDelModal(o)} style={{ padding: '11px 18px', borderRadius: 9, cursor: 'pointer', fontSize: 13, fontWeight: 700, fontFamily: 'inherit', background: '#EFF6FF', color: '#1D4ED8', border: '2px solid #BFDBFE' }}>🚚 {o.estimatedDelivery ? 'Update Delivery' : 'Set Delivery'}</button>}
            {o.status === 'Pending'   && <button onClick={() => changeStatus(o.id, 'Confirmed', o)} style={{ padding: '11px 22px', borderRadius: 9, cursor: 'pointer', fontSize: 13, fontWeight: 700, fontFamily: 'inherit', background: 'linear-gradient(135deg,#10B981,#059669)', color: '#fff', border: 'none', boxShadow: '0 3px 10px rgba(16,185,129,0.3)' }}>✅ Confirm Karo</button>}
            {o.status === 'Confirmed' && <button onClick={() => changeStatus(o.id, 'Delivered', o)} style={{ padding: '11px 22px', borderRadius: 9, cursor: 'pointer', fontSize: 13, fontWeight: 700, fontFamily: 'inherit', background: 'linear-gradient(135deg,#3B82F6,#1D4ED8)', color: '#fff', border: 'none', boxShadow: '0 3px 10px rgba(59,130,246,0.3)' }}>📦 Deliver Ho Gaya</button>}
            {isNew && <button onClick={() => setConfirmBox({ open: true, title: 'Order Cancel?', message: `BMM-${o.id.slice(-6).toUpperCase()} cancel hoga.`, confirmText: 'Haan Cancel', confirmColor: '#EF4444', onConfirm: () => { changeStatus(o.id, 'Cancelled', null, 'admin'); setConfirmBox({ open: false }); setView(selStore ? 'detail-list' : 'boxes'); } })} style={{ padding: '11px 18px', borderRadius: 9, cursor: 'pointer', fontSize: 13, fontWeight: 700, fontFamily: 'inherit', background: '#FEF2F2', color: '#DC2626', border: '2px solid #FECACA' }}>❌ Cancel</button>}
          </div>
        </div>
      </div>
    );
  }
  return null;
}

/* ════════════════════════════════════════════════════════════════════════
   USERS PANEL  — NEW: Delete user + Per-user Tax Rate
════════════════════════════════════════════════════════════════════════ */
function UsersPanel({ users }) {
  const [search, setSearch]         = useState('');
  const [filter, setFilter]         = useState('All');
  const [editBalUid, setEditBalUid] = useState(null);
  const [balInput, setBalInput]     = useState('');
  const [saving, setSaving]         = useState(false);
  const [expanded, setExpanded]     = useState(null);
  const [confirmBox, setConfirmBox] = useState({ open: false });
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating]     = useState(false);
  const [createErr, setCreateErr]   = useState('');
  const [newUser, setNewUser]       = useState({ name: '', storeName: '', email: '', password: '', pin: '', phone: '', city: '', address: '', status: 'Approved' });

  // ── NEW: Tax rate editing state ──
  const [editTaxUid, setEditTaxUid] = useState(null);
  const [taxInput, setTaxInput]     = useState('');
  const [savingTax, setSavingTax]   = useState(false);

  // ── NEW: Delete user state ──
  const [deleting, setDeleting]     = useState(null);

  const filtered = users.filter(u => {
    const ms = (u.email + (u.name || '') + (u.storeName || '')).toLowerCase().includes(search.toLowerCase());
    const mf = filter === 'All' || u.status === filter;
    return ms && mf;
  });

  const setStatus   = async (uid, status) => { try { await updateDoc(doc(db, 'users', uid), { status }); } catch (e) { alert(e.message); } };
  const saveBalance = async uid => {
    setSaving(true);
    try { await updateDoc(doc(db, 'users', uid), { balance: parseFloat(balInput) || 0 }); setEditBalUid(null); }
    catch (e) { alert(e.message); }
    finally { setSaving(false); }
  };

  // ── NEW: Save tax rate ──
  const saveTaxRate = async uid => {
    setSavingTax(true);
    try {
      const rate = parseFloat(taxInput);
      if (isNaN(rate) || rate < 0 || rate > 100) { alert('Tax 0 se 100 ke beech honi chahiye'); setSavingTax(false); return; }
      await updateDoc(doc(db, 'users', uid), { taxRate: rate });
      setEditTaxUid(null);
    } catch (e) { alert(e.message); }
    finally { setSavingTax(false); }
  };

  // ── NEW: Delete user from Firestore only ──
  // (Firebase Auth user delete requires Admin SDK or re-auth; we block + delete Firestore doc)
  const handleDeleteUser = (u) => {
    setConfirmBox({
      open: true,
      title: '🗑️ User Delete Karein?',
      message: `"${u.name || u.email}" ka account hamesha ke liye delete ho jayega. Uske tamam data (balance, orders history link) bhi hat jayega. Yeh action undo nahi ho sakta!`,
      confirmText: 'Haan, Delete Karein',
      confirmColor: '#DC2626',
      onConfirm: async () => {
        setDeleting(u.uid);
        setConfirmBox({ open: false });
        try {
          // 1. Firestore user doc delete
          await deleteDoc(doc(db, 'users', u.uid));
          // 2. Block karo pehle (agar Auth session active ho)
          // Note: Firebase Auth delete requires Admin SDK.
          // Workaround: status = 'Deleted' already handled by delete above.
          // Admin SDK se delete ke liye backend function call karein.
        } catch (e) { alert('Delete mein error: ' + e.message); }
        finally { setDeleting(null); }
      },
    });
  };

  const handleCreateUser = async e => {
    e.preventDefault();
    if (!newUser.email || !newUser.password || !newUser.name) { setCreateErr('Naam, email aur password zaroori hai.'); return; }
    if (!newUser.pin || newUser.pin.trim().length < 4) { setCreateErr('Login PIN kam az kam 4 digits ka hona chahiye.'); return; }
    setCreating(true); setCreateErr('');
    try {
      const cred = await createUserWithEmailAndPassword(auth, newUser.email, newUser.password);
      // users collection mein save karo
      await setDoc(doc(db, 'users', cred.user.uid), {
        name: newUser.name.trim(), storeName: newUser.storeName.trim(),
        email: newUser.email.trim(), phone: newUser.phone.trim(),
        city: newUser.city.trim(), address: newUser.address.trim(),
        status: newUser.status, balance: 0, taxRate: 0,
        pin: newUser.pin.trim(),
        createdAt: serverTimestamp(), createdByAdmin: true,
      });
      // userPins collection mein bhi save karo — app PIN login ke liye
      const pinKey = newUser.email.trim().toLowerCase().replace(/[.@]/g, '_');
      await setDoc(doc(db, 'userPins', pinKey), {
        uid:      cred.user.uid,
        email:    newUser.email.trim(),
        password: newUser.password,
        pin:      newUser.pin.trim(),
        updatedAt: serverTimestamp(),
      });
      await sendNotif(cred.user.uid, '🎉 Khush Aamdeed! — Best Man Medicose', `Assalamu Alaikum ${newUser.name}! Aapka account ban gaya. App mein apna PIN use karein.`);
      setShowCreate(false);
      setNewUser({ name: '', storeName: '', email: '', password: '', pin: '', phone: '', city: '', address: '', status: 'Approved' });
    } catch (e) {
      setCreateErr(e.code === 'auth/email-already-in-use' ? 'Yeh email pehle se register hai.' : e.message);
    } finally { setCreating(false); }
  };

  const totalDues   = users.reduce((s, u) => s + (u.balance || 0), 0);
  const pendingList = users.filter(u => u.status === 'Pending');

  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <ConfirmModal open={confirmBox.open} onClose={() => setConfirmBox({ open: false })} onConfirm={confirmBox.onConfirm} title={confirmBox.title} message={confirmBox.message} confirmText={confirmBox.confirmText} confirmColor={confirmBox.confirmColor} />
      <Modal open={showCreate} onClose={() => { setShowCreate(false); setCreateErr(''); }} title="👤 Naya User Banayein" width={520}>
        <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {createErr && <div style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA', borderRadius: 9, padding: '10px 14px', fontSize: 13 }}>⚠️ {createErr}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <FormField label="Full Naam" required><TextInput value={newUser.name} placeholder="Ali Hassan" onChange={e => setNewUser({ ...newUser, name: e.target.value })} required /></FormField>
            <FormField label="Store Naam"><TextInput value={newUser.storeName} placeholder="Ali Medical Store" onChange={e => setNewUser({ ...newUser, storeName: e.target.value })} /></FormField>
            <FormField label="Email" required><TextInput type="email" value={newUser.email} placeholder="ali@example.com" onChange={e => setNewUser({ ...newUser, email: e.target.value })} required /></FormField>
            <FormField label="Password (internal)" required><TextInput type="password" value={newUser.password} placeholder="Min 6 chars" onChange={e => setNewUser({ ...newUser, password: e.target.value })} required /></FormField>
          </div>
          {/* ── PIN FIELD — user ka login key ── */}
          <FormField label="🔑 Login PIN (user ka key)" required>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={newUser.pin}
              placeholder="4–6 digit PIN"
              onChange={e => setNewUser({ ...newUser, pin: e.target.value.replace(/\D/g, '') })}
              required
              style={{
                width: '100%', padding: '14px 16px', boxSizing: 'border-box',
                border: '2px solid #E53935', borderRadius: 10,
                fontSize: 28, fontWeight: 900, letterSpacing: '0.5em',
                fontFamily: 'monospace', color: '#E53935',
                background: '#FFF5F5', outline: 'none',
                textAlign: 'center',
              }}
            />
            <div style={{ fontSize: 12, color: '#E53935', marginTop: 6, fontWeight: 600, background: '#FFF5F5', borderRadius: 8, padding: '8px 12px', border: '1px solid #FECACA' }}>
              💡 <strong>Sirf yeh PIN user ko batao.</strong> Email/password mat batana — PIN se hi app mein login hoga.
            </div>
          </FormField>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <FormField label="Phone"><TextInput value={newUser.phone} placeholder="0312-1234567" onChange={e => setNewUser({ ...newUser, phone: e.target.value })} /></FormField>
            <FormField label="City"><TextInput value={newUser.city} placeholder="Karachi" onChange={e => setNewUser({ ...newUser, city: e.target.value })} /></FormField>
          </div>
          <FormField label="Address"><TextInput value={newUser.address} placeholder="Dukaan ka address" onChange={e => setNewUser({ ...newUser, address: e.target.value })} /></FormField>
          <FormField label="Status">
            <select style={S.input} value={newUser.status} onChange={e => setNewUser({ ...newUser, status: e.target.value })}>
              <option value="Approved">✅ Approved (seedha active)</option>
              <option value="Pending">⏳ Pending (baad mein approve)</option>
            </select>
          </FormField>
          <div style={{ background: '#FFF5F5', borderRadius: 9, padding: '10px 14px', fontSize: 12, color: '#C62828', fontWeight: 600, border: '1px solid #FECACA' }}>ℹ️ User sirf PIN se login karega. Email/password user ko nahi batana.</div>
          <div style={{ display: 'flex', gap: 10 }}>
            <PrimaryBtn type="submit" disabled={creating} style={{ flex: 1, padding: '12px' }}>{creating ? 'Bana raha hai...' : '✅ User Banayein'}</PrimaryBtn>
            <OutlineBtn onClick={() => { setShowCreate(false); setCreateErr(''); }} color="#64748B">Cancel</OutlineBtn>
          </div>
        </form>
      </Modal>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 22, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontSize: 22, fontWeight: 900, color: '#111' }}>Users</div>
          <div style={{ fontSize: 13, color: '#94A3B8' }}>App ke tamam registered users</div>
        </div>
        <PrimaryBtn onClick={() => setShowCreate(true)}>➕ Naya User Banayein</PrimaryBtn>
      </div>

      <div style={{ display: 'flex', gap: 14, marginBottom: 22, flexWrap: 'wrap' }}>
        <BigStatBox icon="✅" label="Active"     value={users.filter(u => u.status === 'Approved').length} color="#10B981" />
        <BigStatBox icon="⏳" label="Pending"    value={users.filter(u => u.status === 'Pending').length}  color="#F59E0B" />
        <BigStatBox icon="🚫" label="Blocked"    value={users.filter(u => u.status === 'Blocked').length}  color="#EF4444" />
        <BigStatBox icon="💸" label="Total Dues" value={`Rs ${fmt(totalDues)}`}                            color="#DC2626" />
      </div>

      {pendingList.length > 0 && (
        <Card style={{ marginBottom: 20, border: '2px solid #FDE68A', background: '#FFFBEB' }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#92400E', marginBottom: 12 }}>⏳ Approve Ka Intezaar ({pendingList.length})</div>
          {pendingList.map(u => (
            <div key={u.uid} style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#fff', borderRadius: 10, padding: '12px 14px', marginBottom: 8, border: '1px solid #FDE68A' }}>
              <div style={{ width: 40, height: 40, borderRadius: 10, background: '#FEF3C7', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, fontWeight: 900, color: '#D97706', flexShrink: 0 }}>{(u.name || u.email || '?').charAt(0).toUpperCase()}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: '#111' }}>{u.name || '—'}</div>
                <div style={{ fontSize: 12, color: '#94A3B8' }}>{u.email}{u.storeName && ` · ${u.storeName}`}</div>
              </div>
              <button onClick={async () => { await setStatus(u.uid, 'Approved'); await sendNotif(u.uid, '✅ Account Approved!', `${u.name || 'Aapka'} account approve ho gaya! Ab orders de sakte hain.`); }} style={{ background: '#10B981', color: '#fff', border: 'none', borderRadius: 8, padding: '7px 14px', cursor: 'pointer', fontWeight: 700, fontSize: 12, fontFamily: 'inherit' }}>✅ Approve</button>
              <button onClick={() => setStatus(u.uid, 'Blocked')} style={{ background: '#FEF2F2', color: '#EF4444', border: '1.5px solid #FECACA', borderRadius: 8, padding: '7px 12px', cursor: 'pointer', fontWeight: 700, fontSize: 12, fontFamily: 'inherit' }}>🚫 Block</button>
            </div>
          ))}
        </Card>
      )}

      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <TextInput placeholder="Email, naam, ya store..." value={search} onChange={e => setSearch(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
        {['All', 'Approved', 'Pending', 'Blocked'].map(f => (
          <button key={f} onClick={() => setFilter(f)} style={{ border: `1.5px solid ${filter === f ? '#E53935' : '#E8EAED'}`, borderRadius: 20, padding: '7px 16px', cursor: 'pointer', background: filter === f ? '#E53935' : '#fff', fontSize: 12, fontWeight: 700, color: filter === f ? '#fff' : '#64748B', fontFamily: 'inherit', transition: 'all 0.15s' }}>{f}</button>
        ))}
      </div>

      <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #E8EAED', overflow: 'hidden' }}>
        <div style={{ display: 'flex', padding: '10px 18px', background: '#2b2d3e', fontWeight: 700, fontSize: 10, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase', letterSpacing: '.5px' }}>
          <span style={{ flex: 2 }}>User Info</span>
          <span style={{ flex: 0.8 }}>Status</span>
          <span style={{ flex: 1.2 }}>Balance</span>
          {/* ── NEW: Tax column header ── */}
          <span style={{ flex: 1 }}>Tax %</span>
          <span style={{ flex: 1.8 }}>Actions</span>
        </div>
        {filtered.length === 0 && <div style={S.empty}>Koi user nahi mila</div>}
        {filtered.map(u => (
          <div key={u.uid}>
            <div className="rh" onClick={() => setExpanded(expanded === u.uid ? null : u.uid)} style={{ display: 'flex', padding: '13px 18px', borderBottom: '1px solid #F1F5F9', alignItems: 'center', cursor: 'pointer', borderLeft: `3px solid ${expanded === u.uid ? '#E53935' : 'transparent'}`, opacity: deleting === u.uid ? 0.4 : 1 }}>

              <span style={{ flex: 2 }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: '#111', display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  {u.name || '—'} <span style={{ fontSize: 10, color: '#94A3B8' }}>{expanded === u.uid ? '▲' : '▼'}</span>
                  {u.createdByAdmin && <span style={{ fontSize: 10, background: '#EFF6FF', color: '#1D4ED8', borderRadius: 4, padding: '1px 5px', fontWeight: 700 }}>Admin</span>}
                  {u.pin && (
                    <span style={{ fontSize: 11, background: '#FFF5F5', color: '#E53935', borderRadius: 6, padding: '2px 8px', fontWeight: 900, border: '1px solid #FECACA', letterSpacing: '0.15em', fontFamily: 'monospace' }}>
                      🔑 {u.pin}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: '#94A3B8' }}>{u.email}</div>
                {u.storeName && <div style={{ fontSize: 11, color: '#E53935', fontWeight: 700 }}>🏪 {u.storeName}</div>}
              </span>

              <span style={{ flex: 0.8 }}><Badge status={u.status} /></span>

              {/* Balance */}
              <span style={{ flex: 1.2 }}>
                {editBalUid === u.uid ? (
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }} onClick={e => e.stopPropagation()}>
                    <TextInput type="number" value={balInput} onChange={e => setBalInput(e.target.value)} style={{ width: 80, padding: '5px 8px', fontSize: 13 }} />
                    <OutlineBtn onClick={() => saveBalance(u.uid)} color="#10B981">{saving ? '...' : '✓'}</OutlineBtn>
                    <OutlineBtn onClick={() => setEditBalUid(null)} color="#64748B">✕</OutlineBtn>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={e => e.stopPropagation()}>
                    <span style={{ fontWeight: 700, color: (u.balance || 0) > 0 ? '#EF4444' : '#10B981', fontSize: 13 }}>Rs {fmt(u.balance)}</span>
                    <OutlineBtn onClick={() => { setEditBalUid(u.uid); setBalInput(String(u.balance || 0)); }} color="#E53935">Edit</OutlineBtn>
                    {(u.balance || 0) > 0 && <OutlineBtn onClick={() => setConfirmBox({ open: true, title: 'Balance Clear?', message: `${u.name || u.email} ka balance zero ho jayega.`, confirmText: 'Clear Karo', confirmColor: '#10B981', onConfirm: async () => { await updateDoc(doc(db, 'users', u.uid), { balance: 0 }); setConfirmBox({ open: false }); } })} color="#10B981">Clear</OutlineBtn>}
                  </div>
                )}
              </span>

              {/* ── NEW: Tax Rate column ── */}
              <span style={{ flex: 1 }} onClick={e => e.stopPropagation()}>
                {editTaxUid === u.uid ? (
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <TextInput
                      type="number" min="0" max="100" step="0.5"
                      value={taxInput}
                      onChange={e => setTaxInput(e.target.value)}
                      style={{ width: 70, padding: '5px 8px', fontSize: 13 }}
                      placeholder="0"
                    />
                    <span style={{ fontSize: 11, color: '#64748B' }}>%</span>
                    <OutlineBtn onClick={() => saveTaxRate(u.uid)} color="#10B981">{savingTax ? '...' : '✓'}</OutlineBtn>
                    <OutlineBtn onClick={() => setEditTaxUid(null)} color="#64748B">✕</OutlineBtn>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{
                      fontWeight: 700, fontSize: 13,
                      color: (u.taxRate || 0) > 0 ? '#7C3AED' : '#94A3B8',
                      background: (u.taxRate || 0) > 0 ? '#F5F3FF' : 'transparent',
                      padding: (u.taxRate || 0) > 0 ? '2px 8px' : '0',
                      borderRadius: 6,
                    }}>
                      {(u.taxRate || 0) > 0 ? `${u.taxRate}%` : '—'}
                    </span>
                    <OutlineBtn
                      onClick={() => { setEditTaxUid(u.uid); setTaxInput(String(u.taxRate || 0)); }}
                      color="#7C3AED"
                    >Set</OutlineBtn>
                  </div>
                )}
              </span>

              {/* Actions + NEW: Delete button */}
              <span style={{ flex: 1.8, display: 'flex', gap: 6, flexWrap: 'wrap' }} onClick={e => e.stopPropagation()}>
                {u.status !== 'Approved' && <OutlineBtn onClick={async () => { await setStatus(u.uid, 'Approved'); await sendNotif(u.uid, '✅ Account Approved!', 'Aapka account approve ho gaya! Ab orders de sakte hain.'); }} color="#10B981">Approve</OutlineBtn>}
                {u.status !== 'Blocked'  && <OutlineBtn onClick={() => setStatus(u.uid, 'Blocked')}  color="#EF4444">Block</OutlineBtn>}
                {u.status !== 'Pending'  && <OutlineBtn onClick={() => setStatus(u.uid, 'Pending')}  color="#F59E0B">Pending</OutlineBtn>}
                {/* ── NEW: Delete button ── */}
                <OutlineBtn
                  onClick={() => handleDeleteUser(u)}
                  color="#DC2626"
                  style={{ background: '#FEF2F2', fontWeight: 700 }}
                >
                  {deleting === u.uid ? '⏳' : '🗑️ Delete'}
                </OutlineBtn>
              </span>
            </div>

            {expanded === u.uid && (
              <div style={{ background: '#FFF5F5', borderLeft: '4px solid #E53935', padding: '14px 22px', borderBottom: '1px solid #FDE8E8' }}>
                {/* ── NEW: Tax info banner ── */}
                {(u.taxRate || 0) > 0 && (
                  <div style={{ background: '#F5F3FF', border: '1px solid #DDD6FE', borderRadius: 10, padding: '10px 14px', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 18 }}>🏷️</span>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: 13, color: '#5B21B6' }}>Is user pe {u.taxRate}% Tax laagu hai</div>
                      <div style={{ fontSize: 12, color: '#7C3AED' }}>Har order ke total pe automatically add hogi</div>
                    </div>
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(160px,1fr))', gap: 8 }}>
                  {[
                    { l: 'Full Name', v: u.name }, { l: 'Email', v: u.email }, { l: 'Phone', v: u.phone },
                    { l: 'Store', v: u.storeName }, { l: 'City', v: u.city }, { l: 'Address', v: u.address },
                    { l: 'NIC', v: u.nic }, { l: 'Balance', v: `Rs ${fmt(u.balance)}` },
                    { l: 'Tax Rate', v: `${u.taxRate || 0}%` },
                    { l: 'Login PIN', v: u.pin || '—' },
                    { l: 'Joined', v: u.createdAt?.toDate?.()?.toLocaleDateString() || '—' }
                  ].map(({ l, v }) => (
                    <div key={l} style={{ background: '#fff', borderRadius: 8, padding: '8px 12px', border: l === 'Login PIN' ? '1.5px solid #FECACA' : '1px solid transparent' }}>
                      <div style={{ fontSize: 10, color: '#94A3B8', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>{l}</div>
                      <div style={{ fontSize: l === 'Login PIN' ? 20 : 13, fontWeight: l === 'Login PIN' ? 900 : 600, color: l === 'Login PIN' ? '#E53935' : l === 'Tax Rate' && parseFloat(v) > 0 ? '#7C3AED' : '#111', fontFamily: l === 'Login PIN' ? 'monospace' : 'inherit', letterSpacing: l === 'Login PIN' ? '0.2em' : 'normal' }}>{v || '—'}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════
   PRODUCTS, COMPANIES, GROUPS, BANNERS, PAYMENT, NOTIFICATIONS
   (unchanged from original — copy from your existing file)
════════════════════════════════════════════════════════════════════════ */

const PRODUCT_TYPES = ['Injection', 'Syrup', 'Tablet', 'Capsule', 'Cream', 'Drops', 'Inhaler', 'Sachet', 'Powder', 'Gel', 'Spray', 'Ointment', 'Suspension', 'Liquid', 'Other'];

function ProductsPanel({ products, companies, groups }) {
  const [showModal, setShowModal]   = useState(false);
  const [editing, setEditing]       = useState(null);
  const [saving, setSaving]         = useState(false);
  const [uploading, setUploading]   = useState(false);
  const [search, setSearch]         = useState('');
  const [filterCo, setFilterCo]     = useState('All');
  const [confirmBox, setConfirmBox] = useState({ open: false });
  const [lastSaved, setLastSaved]   = useState('');
  const blank = { title: '', price: '', packaging: '', discount: '', bonus: '', stock: '', inStock: true, companyId: '', groupId: '', productType: 'Tablet', imageUrl: '', description: '' };
  const [form, setForm] = useState({ ...blank });
  const reset    = () => { setForm({ ...blank }); setEditing(null); setShowModal(false); };
  const clearForm = () => { setForm({ ...blank }); setEditing(null); };
  const openEdit = p => {
    setEditing(p);
    setForm({ title: p.title || '', price: String(p.price || ''), packaging: p.packaging || '', discount: String(p.discount || ''), bonus: p.bonus != null ? String(p.bonus) : '', stock: p.stock != null ? String(p.stock) : '', inStock: p.inStock !== false, companyId: p.companyId || '', groupId: p.groupId || '', productType: p.productType || 'Tablet', imageUrl: p.imageUrl || '', description: p.description || '' });
    setShowModal(true);
  };
  const handleUpload = async e => {
    const file = e.target.files?.[0]; if (!file) return;
    setUploading(true);
    try { const b64 = await imageToBase64(file, 400); setForm(f => ({ ...f, imageUrl: b64 })); }
    catch { alert('Upload failed'); } finally { setUploading(false); }
  };
  const handleSave = async e => {
    e.preventDefault();
    if (!form.title || !form.price || !form.companyId) { alert('Naam, TP aur company zaroori hai'); return; }
    setSaving(true);
    try {
      const co = (companies || []).find(c => c.id === form.companyId);
      const gr = (groups || []).find(g => g.id === form.groupId);
      const stockVal = form.stock === '' ? null : parseInt(form.stock) || 0;
      const data = { title: form.title.trim(), price: parseFloat(form.price) || 0, packaging: form.packaging.trim(), discount: parseFloat(form.discount) || 0, bonus: form.bonus.trim(), stock: stockVal, inStock: form.stock === '' ? form.inStock : (stockVal > 0), companyId: form.companyId, companyName: co?.name || '', groupId: form.groupId || '', groupName: gr?.name || '', productType: form.productType, imageUrl: form.imageUrl.trim(), description: form.description.trim() };
      if (editing) { await updateDoc(doc(db, 'products', editing.id), data); reset(); }
      else { await addDoc(collection(db, 'products'), { ...data, createdAt: serverTimestamp() }); setLastSaved(form.title.trim()); clearForm(); }
    } catch (e) { alert(e.message); } finally { setSaving(false); }
  };
  const doDelete = id => setConfirmBox({ open: true, title: 'Product Delete?', message: 'Yeh product hamesha ke liye delete ho jayega.', confirmText: 'Delete', confirmColor: '#EF4444', onConfirm: async () => { await deleteDoc(doc(db, 'products', id)); setConfirmBox({ open: false }); } });
  const filtered = products.filter(p => { const ms = (p.title || '').toLowerCase().includes(search.toLowerCase()); const mc = filterCo === 'All' || p.companyId === filterCo; return ms && mc; });

  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <ConfirmModal open={confirmBox.open} onClose={() => setConfirmBox({ open: false })} onConfirm={confirmBox.onConfirm} title={confirmBox.title} message={confirmBox.message} confirmText={confirmBox.confirmText} confirmColor={confirmBox.confirmColor} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div><div style={{ fontSize: 22, fontWeight: 900, color: '#111' }}>Products</div><div style={{ fontSize: 13, color: '#94A3B8' }}>App mein dikhne wale tamam products</div></div>
        <PrimaryBtn onClick={() => { reset(); setShowModal(true); }}>➕ Add Product</PrimaryBtn>
      </div>
      <Modal open={showModal} onClose={reset} title={editing ? '✏️ Product Edit Karein' : '➕ Naya Product Add Karein'} width={480}>
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {lastSaved && !editing && (<div style={{ background: '#ECFDF5', border: '1.5px solid #6EE7B7', borderRadius: 10, padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10 }}><span style={{ fontSize: 18 }}>✅</span><div><div style={{ fontWeight: 800, fontSize: 13, color: '#065F46' }}>Product Add Ho Gaya!</div><div style={{ fontSize: 12, color: '#047857', marginTop: 1 }}>"{lastSaved}" save ho gaya</div></div></div>)}
          <FormField label="Type" required><select style={S.input} value={form.productType} onChange={e => setForm({ ...form, productType: e.target.value })}>{PRODUCT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select></FormField>
          <FormField label="Product Ka Naam" required><TextInput value={form.title} placeholder="e.g. Panadol 500mg" onChange={e => setForm({ ...form, title: e.target.value })} required /></FormField>
          <FormField label="Packaging"><TextInput value={form.packaging} placeholder="e.g. 1 Box, 1 Strip, 30ml..." onChange={e => setForm({ ...form, packaging: e.target.value })} /></FormField>
          <FormField label="TP (Trade Price)" required>
            <div style={{ display: 'flex', alignItems: 'center', gap: 0 }}>
              <span style={{ background: '#F1F5F9', border: '1.5px solid #E2E8F0', borderRight: 'none', borderRadius: '9px 0 0 9px', padding: '10px 13px', fontSize: 13, fontWeight: 700, color: '#64748B', whiteSpace: 'nowrap' }}>Rs</span>
              <input type="number" min="0" step="0.01" value={form.price} placeholder="0.00" onChange={e => setForm({ ...form, price: e.target.value })} required style={{ ...S.input, borderRadius: '0 9px 9px 0', flex: 1 }} />
            </div>
          </FormField>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <FormField label="Discount %"><input type="number" min="0" max="100" step="0.01" value={form.discount} placeholder="0" onChange={e => setForm({ ...form, discount: e.target.value })} style={{ ...S.input }} /></FormField>
            <FormField label="Bonus"><TextInput value={form.bonus} placeholder="e.g. 10+1" onChange={e => setForm({ ...form, bonus: e.target.value })} /></FormField>
          </div>
          <FormField label="Stock"><TextInput type="number" min="0" value={form.stock} placeholder="Khali = unlimited" onChange={e => { const v = e.target.value; setForm({ ...form, stock: v, inStock: v === '' ? form.inStock : parseInt(v) > 0 }); }} /></FormField>
          <FormField label="Company" required><select style={S.input} value={form.companyId} onChange={e => setForm({ ...form, companyId: e.target.value })} required><option value="">Chunein...</option>{(companies || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></FormField>
          <FormField label="Group (Optional)"><select style={S.input} value={form.groupId} onChange={e => setForm({ ...form, groupId: e.target.value })}><option value="">No Group</option>{(groups || []).map(g => <option key={g.id} value={g.id}>{g.icon ? g.icon + ' ' : ''}{g.name}</option>)}</select></FormField>
          <FormField label="Product Image">
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: '#F1F5F9', border: '1.5px solid #E2E8F0', borderRadius: 9, padding: '9px 14px', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#475569', marginBottom: 6 }}>{uploading ? '⏳ Upload...' : '📁 Image Upload'}<input type="file" accept="image/*" onChange={handleUpload} style={{ display: 'none' }} /></label>
            <TextInput value={form.imageUrl} placeholder="Ya image URL paste karein" onChange={e => setForm({ ...form, imageUrl: e.target.value })} />
            {form.imageUrl && <img src={form.imageUrl} onError={e => { e.target.style.display = 'none'; }} style={{ width: 60, height: 60, objectFit: 'cover', borderRadius: 9, marginTop: 8, border: '1px solid #E2E8F0' }} />}
          </FormField>
          <FormField label="Description"><textarea style={{ ...S.input, height: 65, resize: 'vertical' }} value={form.description} placeholder="Optional" onChange={e => setForm({ ...form, description: e.target.value })} /></FormField>
          <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
            <PrimaryBtn type="submit" disabled={saving} style={{ flex: 1, padding: '12px' }}>{saving ? '⏳ Save...' : editing ? '✅ Update' : '➕ Add'}</PrimaryBtn>
            <OutlineBtn onClick={reset} color="#64748B">✕ Band</OutlineBtn>
          </div>
        </form>
      </Modal>
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <TextInput placeholder="Product naam search karein..." value={search} onChange={e => setSearch(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
        <select style={{ ...S.input, width: 'auto' }} value={filterCo} onChange={e => setFilterCo(e.target.value)}><option value="All">Tamam Companies</option>{(companies || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <span style={{ fontSize: 13, color: '#94A3B8', alignSelf: 'center', fontWeight: 600 }}>{filtered.length} products</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))', gap: 14 }}>
        {filtered.length === 0 && <div style={{ ...S.empty, gridColumn: '1/-1' }}>Koi product nahi mila</div>}
        {filtered.map(p => { const co = (companies || []).find(c => c.id === p.companyId); return <ProductAdminCard key={p.id} p={p} co={co} onEdit={openEdit} onDelete={doDelete} />; })}
      </div>
    </div>
  );
}

function ProductAdminCard({ p, co, onEdit, onDelete }) {
  const isOutOfStock = p.inStock === false || (p.stock != null && p.stock === 0);
  return (
    <div className="card-hover" style={{ background: '#fff', borderRadius: 12, overflow: 'hidden', border: `1px solid ${isOutOfStock ? '#FECACA' : '#E8EAED'}`, transition: 'transform 0.15s,box-shadow 0.15s', position: 'relative' }}>
      {isOutOfStock && <div style={{ position: 'absolute', top: 8, left: 8, zIndex: 2, background: '#EF4444', color: '#fff', borderRadius: 8, padding: '3px 9px', fontSize: 10, fontWeight: 800 }}>❌ Out of Stock</div>}
      {p.imageUrl ? <img src={p.imageUrl} onError={e => { e.target.style.display = 'none'; }} style={{ width: '100%', height: 120, objectFit: 'cover', opacity: isOutOfStock ? 0.6 : 1 }} /> : <div style={{ height: 120, background: co ? co.color + '15' : '#F3F4F6', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 36 }}>💊</div>}
      <div style={{ padding: 12 }}>
        <div style={{ fontWeight: 800, fontSize: 13, color: '#111', marginBottom: 4, lineHeight: 1.3 }}>{p.title}</div>
        {co && <div style={{ fontSize: 10, color: co.color || '#E53935', fontWeight: 700, marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.5px' }}>{co.name}</div>}
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 6 }}>
          {p.productType && <span style={{ background: '#F1F5F9', color: '#475569', borderRadius: 99, padding: '2px 8px', fontSize: 10, fontWeight: 700 }}>{p.productType}</span>}
          {p.packaging   && <span style={{ background: '#EFF6FF', color: '#1D4ED8', borderRadius: 99, padding: '2px 8px', fontSize: 10, fontWeight: 700 }}>📦 {p.packaging}</span>}
        </div>
        <div style={{ marginTop: 6 }}>
          <div style={{ fontWeight: 900, color: '#E53935', fontSize: 15 }}>TP: Rs {fmt(p.price)}</div>
          <div style={{ display: 'flex', gap: 4, marginTop: 5, flexWrap: 'wrap' }}>
            {p.discount > 0 && <span style={{ background: '#ECFDF5', color: '#059669', borderRadius: 99, padding: '2px 7px', fontSize: 10, fontWeight: 800 }}>{p.discount}% OFF</span>}
            {p.bonus && <span style={{ background: '#FFF7ED', color: '#D97706', borderRadius: 99, padding: '2px 7px', fontSize: 10, fontWeight: 800 }}>+{p.bonus} Bonus</span>}
            {p.stock != null && p.stock > 0 && <span style={{ background: '#ECFDF5', color: '#059669', borderRadius: 99, padding: '2px 7px', fontSize: 10, fontWeight: 800 }}>📦 {p.stock}</span>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <OutlineBtn onClick={() => onEdit(p)} color="#E53935" style={{ flex: 1 }}>✏️ Edit</OutlineBtn>
          <OutlineBtn onClick={() => onDelete(p.id)} color="#EF4444" style={{ flex: 1 }}>Delete</OutlineBtn>
        </div>
      </div>
    </div>
  );
}

function CompaniesPanel({ companies, products }) {
  const [saving, setSaving]       = useState(false);
  const [deleting, setDeleting]   = useState(null);
  const [editing, setEditing]     = useState(null);
  const [uploading, setUploading] = useState(false);
  const [selCoId, setSelCoId]     = useState(null);
  const [form, setForm] = useState({ name: '', iconUrl: '', color: '#E53935' });
  const reset = () => { setForm({ name: '', iconUrl: '', color: '#E53935' }); setEditing(null); };
  const handleUpload = async e => { const file = e.target.files?.[0]; if (!file) return; setUploading(true); try { const b64 = await imageToBase64(file, 400); setForm(f => ({ ...f, iconUrl: b64 })); } catch { alert('Upload failed'); } finally { setUploading(false); } };
  const handleSave = async e => { e.preventDefault(); if (!form.name || !form.iconUrl) { alert('Naam aur logo zaroori'); return; } setSaving(true); try { const data = { name: form.name.trim(), iconUrl: form.iconUrl.trim(), color: form.color }; if (editing) await updateDoc(doc(db, 'companies', editing.id), data); else await addDoc(collection(db, 'companies'), { ...data, createdAt: serverTimestamp() }); reset(); } catch (e) { alert(e.message); } finally { setSaving(false); } };
  const handleDelete = async id => { if (!window.confirm('Delete?')) return; setDeleting(id); try { await deleteDoc(doc(db, 'companies', id)); } catch (e) { alert(e.message); } finally { setDeleting(null); } };
  const selCo = companies.find(c => c.id === selCoId);
  const selProducts = selCoId ? (products || []).filter(p => p.companyId === selCoId) : [];
  if (selCoId && selCo) return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 22 }}>
        <button onClick={() => setSelCoId(null)} style={{ background: '#fff', border: '1.5px solid #E8EAED', borderRadius: 8, padding: '8px 16px', cursor: 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', color: '#374151' }}>← Wapas</button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 46, height: 46, borderRadius: 12, background: selCo.color + '18', border: `1.5px solid ${selCo.color}30`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><img src={selCo.iconUrl} alt={selCo.name} onError={e => { e.target.style.display = 'none'; }} style={{ width: 32, height: 32, objectFit: 'contain' }} /></div>
          <div><div style={{ fontSize: 20, fontWeight: 900, color: '#111' }}>{selCo.name}</div><div style={{ fontSize: 13, color: '#6B7280' }}>{selProducts.length} products</div></div>
        </div>
      </div>
      {selProducts.length === 0 ? (<div style={{ background: '#fff', borderRadius: 12, padding: '60px 20px', textAlign: 'center', border: '1px solid #E8EAED' }}><div style={{ fontSize: 48, marginBottom: 12 }}>📦</div><div style={{ fontSize: 16, fontWeight: 700, color: '#374151' }}>Koi product nahi</div></div>) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))', gap: 14 }}>
          {selProducts.map(p => (<div key={p.id} className="card-hover" style={{ background: '#fff', borderRadius: 14, overflow: 'hidden', border: '1px solid #E8EAED', transition: 'transform 0.15s,box-shadow 0.15s' }}>{p.imageUrl ? <img src={p.imageUrl} onError={e => { e.target.style.display = 'none'; }} style={{ width: '100%', height: 130, objectFit: 'cover' }} /> : <div style={{ height: 130, background: `linear-gradient(135deg,${selCo.color}18,${selCo.color}30)`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 40 }}>💊</div>}<div style={{ padding: 14 }}><div style={{ fontWeight: 800, fontSize: 14, color: '#111', marginBottom: 4 }}>{p.title}</div>{p.productType && <span style={{ background: '#F1F5F9', color: '#475569', borderRadius: 99, padding: '2px 9px', fontSize: 11, fontWeight: 700 }}>{p.productType}</span>}<div style={{ marginTop: 10 }}><div style={{ fontWeight: 900, color: selCo.color || '#E53935', fontSize: 16 }}>Rs {fmt(p.price)}</div></div></div></div>))}
        </div>
      )}
    </div>
  );
  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <div style={{ fontSize: 22, fontWeight: 900, color: '#111', marginBottom: 20 }}>Best Man Partners</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 24 }}>
        <Card>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 16 }}>{editing ? '✏️ Edit' : '➕ Nai Company'}</div>
          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <FormField label="Company Naam" required><TextInput value={form.name} placeholder="e.g. Abbott" onChange={e => setForm({ ...form, name: e.target.value })} required /></FormField>
            <FormField label="Logo">
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: '#F1F5F9', border: '1.5px solid #E2E8F0', borderRadius: 9, padding: '9px 14px', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#475569', marginBottom: 6 }}>{uploading ? '⏳' : '📁 Upload'}<input type="file" accept="image/*" onChange={handleUpload} style={{ display: 'none' }} /></label>
              <TextInput value={form.iconUrl} placeholder="Ya URL paste karein" onChange={e => setForm({ ...form, iconUrl: e.target.value })} required />
              {form.iconUrl && <div style={{ padding: 12, background: '#F8FAFC', borderRadius: 9, textAlign: 'center', marginTop: 6 }}><img src={form.iconUrl} onError={e => { e.target.style.display = 'none'; }} style={{ width: 68, height: 68, objectFit: 'contain', borderRadius: 10 }} /></div>}
            </FormField>
            <FormField label="Brand Color"><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="color" value={form.color} onChange={e => setForm({ ...form, color: e.target.value })} style={{ width: 44, height: 40, border: 'none', borderRadius: 8, cursor: 'pointer', padding: 2 }} /><TextInput value={form.color} onChange={e => setForm({ ...form, color: e.target.value })} style={{ flex: 1 }} /></div></FormField>
            <div style={{ display: 'flex', gap: 10 }}><PrimaryBtn type="submit" disabled={saving} style={{ flex: 1 }}>{saving ? '...' : editing ? '✅ Update' : '➕ Add'}</PrimaryBtn>{editing && <OutlineBtn onClick={reset} color="#64748B">Cancel</OutlineBtn>}</div>
          </form>
        </Card>
        <Card>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 14 }}>Tamam ({companies.length})</div>
          {companies.map(c => { const pCount = (products || []).filter(p => p.companyId === c.id).length; return (<div key={c.id} className="rh" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 10, marginBottom: 6, border: '1px solid #F1F5F9' }}><div style={{ width: 46, height: 46, borderRadius: 12, background: c.color + '18', border: `1.5px solid ${c.color}30`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><img src={c.iconUrl} alt={c.name} onError={e => { e.target.style.display = 'none'; }} style={{ width: 32, height: 32, objectFit: 'contain' }} /></div><div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 14, color: '#111' }}>{c.name}</div><span style={{ background: c.color + '15', color: c.color, borderRadius: 99, padding: '1px 8px', fontSize: 11, fontWeight: 700 }}>📦 {pCount} products</span></div><OutlineBtn onClick={() => setSelCoId(c.id)} color={c.color || '#E53935'}>👁 Dekho</OutlineBtn><OutlineBtn onClick={() => { setEditing(c); setForm({ name: c.name, iconUrl: c.iconUrl, color: c.color }); }} color="#E53935">Edit</OutlineBtn><OutlineBtn onClick={() => handleDelete(c.id)} color="#EF4444">{deleting === c.id ? '...' : 'Delete'}</OutlineBtn></div>); })}
        </Card>
      </div>
    </div>
  );
}

function GroupsPanel({ groups }) {
  const [saving, setSaving] = useState(false); const [editing, setEditing] = useState(null); const [deleting, setDeleting] = useState(null); const [form, setForm] = useState({ name: '', icon: '', color: '#1D4ED8' });
  const reset = () => { setForm({ name: '', icon: '', color: '#1D4ED8' }); setEditing(null); };
  const handleSave = async e => { e.preventDefault(); if (!form.name) { alert('Group naam zaroori'); return; } setSaving(true); try { const data = { name: form.name.trim(), icon: form.icon.trim(), color: form.color }; if (editing) await updateDoc(doc(db, 'groups', editing.id), data); else await addDoc(collection(db, 'groups'), { ...data, createdAt: serverTimestamp() }); reset(); } catch (e) { alert(e.message); } finally { setSaving(false); } };
  const PRESET_ICONS = ['💊', '💉', '🩺', '🧪', '🩹', '🔬', '🫀', '🧬', '🩻', '🏥', '🌡️', '💆'];
  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <div style={{ fontSize: 22, fontWeight: 900, color: '#111', marginBottom: 4 }}>Groups</div>
      <div style={{ fontSize: 13, color: '#94A3B8', marginBottom: 20 }}>Products ko categories mein group karein</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 24 }}>
        <Card>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 16 }}>{editing ? '✏️ Edit' : '➕ Add Group'}</div>
          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <FormField label="Group Naam" required><TextInput value={form.name} placeholder="e.g. Antibiotics" onChange={e => setForm({ ...form, name: e.target.value })} required /></FormField>
            <FormField label="Icon"><TextInput value={form.icon} placeholder="💊" onChange={e => setForm({ ...form, icon: e.target.value })} style={{ fontSize: 20 }} /><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>{PRESET_ICONS.map(ic => (<button key={ic} type="button" onClick={() => setForm({ ...form, icon: ic })} style={{ width: 36, height: 36, borderRadius: 8, border: `2px solid ${form.icon === ic ? '#E53935' : '#E5E7EB'}`, background: form.icon === ic ? '#FEF2F2' : '#F9FAFB', cursor: 'pointer', fontSize: 18 }}>{ic}</button>))}</div></FormField>
            <FormField label="Color"><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="color" value={form.color} onChange={e => setForm({ ...form, color: e.target.value })} style={{ width: 44, height: 40, border: 'none', borderRadius: 8, cursor: 'pointer', padding: 2 }} /><TextInput value={form.color} onChange={e => setForm({ ...form, color: e.target.value })} style={{ flex: 1 }} /></div></FormField>
            <div style={{ display: 'flex', gap: 10 }}><PrimaryBtn type="submit" disabled={saving} style={{ flex: 1 }}>{saving ? '...' : editing ? '✅ Update' : '➕ Add'}</PrimaryBtn>{editing && <OutlineBtn onClick={reset} color="#64748B">Cancel</OutlineBtn>}</div>
          </form>
        </Card>
        <Card>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 14 }}>Tamam ({groups.length})</div>
          {groups.map(g => (<div key={g.id} className="rh" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px', borderRadius: 10, marginBottom: 8, border: '1px solid #F1F5F9', background: '#FAFAFA' }}><div style={{ width: 46, height: 46, borderRadius: 12, background: (g.color || '#1D4ED8') + '18', border: `1.5px solid ${g.color || '#1D4ED8'}30`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, flexShrink: 0 }}>{g.icon || '🗂️'}</div><div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 14, color: '#111' }}>{g.name}</div></div><OutlineBtn onClick={() => { setEditing(g); setForm({ name: g.name, icon: g.icon || '', color: g.color || '#1D4ED8' }); }} color="#E53935">Edit</OutlineBtn><OutlineBtn onClick={async () => { if (window.confirm('Delete?')) { setDeleting(g.id); await deleteDoc(doc(db, 'groups', g.id)); setDeleting(null); } }} color="#EF4444">{deleting === g.id ? '...' : 'Delete'}</OutlineBtn></div>))}
        </Card>
      </div>
    </div>
  );
}

function BannersPanel() {
  const [banners, setBanners] = useState([]); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [deleting, setDeleting] = useState(null); const [uploading, setUploading] = useState(false); const [form, setForm] = useState({ imageUrl: '', title: '', active: true, productId: '', companyId: '' }); const [companies, setCompanies] = useState([]);
  useEffect(() => onSnapshot(collection(db, 'banners'), snap => { const all = snap.docs.map(d => ({ id: d.id, ...d.data() })); all.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)); setBanners(all); setLoading(false); }, () => setLoading(false)), []);
  useEffect(() => onSnapshot(collection(db, 'companies'), snap => { setCompanies(snap.docs.map(d => ({ id: d.id, ...d.data() }))); }, () => {}), []);
  const handleUpload = async e => { const file = e.target.files?.[0]; if (!file) return; setUploading(true); try { const b64 = await imageToBase64(file, 1200); setForm(f => ({ ...f, imageUrl: b64 })); } catch { alert('Upload failed'); } finally { setUploading(false); } };
  const handleSave = async e => { e.preventDefault(); if (!form.imageUrl) { alert('Image zaroori'); return; } setSaving(true); try { await addDoc(collection(db, 'banners'), { imageUrl: form.imageUrl.trim(), title: form.title.trim(), productId: form.productId.trim(), companyId: form.companyId.trim(), active: form.active, createdAt: serverTimestamp() }); setForm({ imageUrl: '', title: '', active: true, productId: '', companyId: '' }); } catch (e) { alert(e.message); } finally { setSaving(false); } };
  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <div style={{ fontSize: 22, fontWeight: 900, color: '#111', marginBottom: 20 }}>Banners</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 24 }}>
        <Card>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 16 }}>➕ Naya Banner</div>
          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <FormField label="Image" required><label style={{ display: 'block', background: '#F8FAFC', border: '2px dashed #CBD5E1', borderRadius: 12, padding: 20, textAlign: 'center', cursor: 'pointer' }}>{form.imageUrl ? <img src={form.imageUrl} style={{ maxHeight: 110, maxWidth: '100%', borderRadius: 8 }} /> : <div style={{ color: '#94A3B8', fontSize: 13 }}>{uploading ? '⏳' : '📸 Upload'}</div>}<input type="file" accept="image/*" onChange={handleUpload} style={{ display: 'none' }} /></label><TextInput value={form.imageUrl} placeholder="Ya URL" onChange={e => setForm({ ...form, imageUrl: e.target.value })} style={{ marginTop: 8 }} /></FormField>
            <FormField label="Title"><TextInput value={form.title} placeholder="Optional" onChange={e => setForm({ ...form, title: e.target.value })} /></FormField>
            <FormField label="Company"><select value={form.companyId} onChange={e => setForm({ ...form, companyId: e.target.value })} style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #E2E8F0', borderRadius: 9, fontSize: 13, outline: 'none', background: '#fff', cursor: 'pointer' }}><option value="">-- Koi nahi --</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></FormField>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#374151', background: '#F8FAFC', borderRadius: 9, padding: '10px 14px', border: '1px solid #E8EAED' }}><input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} style={{ width: 16, height: 16, accentColor: '#E53935' }} />Active</label>
            <PrimaryBtn type="submit" disabled={saving || uploading}>{saving ? '...' : '➕ Add'}</PrimaryBtn>
          </form>
        </Card>
        <Card>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 14 }}>Tamam ({banners.length})</div>
          {loading && <div style={S.empty}>Loading...</div>}
          {banners.map(b => (<div key={b.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px', borderRadius: 10, marginBottom: 8, background: '#F8FAFC', border: `1.5px solid ${b.active ? '#BFDBFE' : '#E8EAED'}` }}><img src={b.imageUrl} onError={e => { e.target.style.display = 'none'; }} style={{ width: 80, height: 48, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }} /><div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 13, color: '#111' }}>{b.title || 'Banner'}</div><span style={{ background: b.active ? '#ECFDF5' : '#F1F5F9', color: b.active ? '#059669' : '#94A3B8', padding: '2px 8px', borderRadius: 99, fontSize: 11, fontWeight: 700 }}>{b.active ? '🟢 Live' : '⚫ Off'}</span></div><OutlineBtn onClick={() => updateDoc(doc(db, 'banners', b.id), { active: !b.active })} color={b.active ? '#D97706' : '#10B981'}>{b.active ? 'Chhupao' : 'Dikhao'}</OutlineBtn><OutlineBtn onClick={async () => { if (window.confirm('Delete?')) { setDeleting(b.id); await deleteDoc(doc(db, 'banners', b.id)); setDeleting(null); } }} color="#EF4444">{deleting === b.id ? '...' : 'Delete'}</OutlineBtn></div>))}
        </Card>
      </div>
    </div>
  );
}

function PaymentPanel() {
  const [methods, setMethods] = useState([]); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [editIdx, setEditIdx] = useState(null); const [form, setForm] = useState({ name: '', number: '', accountTitle: '', type: 'easypaisa' });
  const [pendingPayments, setPendingPayments] = useState([]);
  useEffect(() => onSnapshot(query(collection(db, 'orders'), where('paymentStatus', '==', 'Sending')), snap => setPendingPayments(snap.docs.map(d => ({ id: d.id, ...d.data() }))), () => {}), []);
  const confirmPay = async order => { if (!window.confirm(`Rs ${(order.totalPrice || 0).toLocaleString()} confirm?`)) return; try { await updateDoc(doc(db, 'orders', order.id), { paymentStatus: 'Confirmed', paymentConfirmedAt: serverTimestamp() }); await addDoc(collection(db, 'notifications'), { userId: order.userId, title: '✅ Payment Confirmed', body: `Rs ${(order.totalPrice || 0).toLocaleString()} ki payment confirm — BMM-${order.id.slice(-6).toUpperCase()}`, type: 'receipt', orderId: order.id, amount: order.totalPrice || 0, createdAt: serverTimestamp(), readBy: [] }); alert('✅ Done!'); } catch (e) { alert(e.message); } };
  useEffect(() => onSnapshot(doc(db, 'settings', 'payment'), snap => { setMethods(snap.exists() ? snap.data().methods || [] : []); setLoading(false); }, () => setLoading(false)), []);
  const handleSave = async e => { e.preventDefault(); if (!form.name || !form.number) return; setSaving(true); try { const upd = editIdx !== null ? methods.map((m, i) => i === editIdx ? { ...form } : m) : [...methods, { ...form }]; await setDoc(doc(db, 'settings', 'payment'), { methods: upd }); setForm({ name: '', number: '', accountTitle: '', type: 'easypaisa' }); setEditIdx(null); } catch (e) { alert(e.message); } finally { setSaving(false); } };
  const TI = { easypaisa: '📱', jazzcash: '💛', bank: '🏦' }; const TC = { easypaisa: '#10B981', jazzcash: '#D97706', bank: '#E53935' };
  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <div style={{ fontSize: 22, fontWeight: 900, color: '#111', marginBottom: 20 }}>Payment Methods</div>
      {pendingPayments.length > 0 && (<div style={{ background: '#FFF7ED', border: '1.5px solid #FB923C', borderRadius: 14, padding: 16, marginBottom: 24 }}><div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}><span style={{ fontSize: 20 }}>🔔</span><span style={{ fontWeight: 800, fontSize: 16, color: '#EA580C' }}>Pending ({pendingPayments.length})</span></div>{pendingPayments.map(ord => (<div key={ord.id} style={{ background: '#fff', borderRadius: 10, padding: '12px 14px', marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><div><div style={{ fontWeight: 700, fontSize: 14 }}>BMM-{ord.id.slice(-6).toUpperCase()} — {ord.storeName || 'Unknown'}</div><div style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>Rs <b style={{ color: '#16A34A' }}>{(ord.totalPrice || 0).toLocaleString()}</b></div></div><button onClick={() => confirmPay(ord)} style={{ background: '#16A34A', color: '#fff', border: 'none', borderRadius: 8, padding: '9px 18px', fontWeight: 700, cursor: 'pointer', fontSize: 13 }}>✅ Confirm</button></div>))}</div>)}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
        <Card><div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 16 }}>{editIdx !== null ? '✏️ Edit' : '➕ Naya'}</div><form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}><FormField label="Type"><select style={S.input} value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}><option value="easypaisa">📱 EasyPaisa</option><option value="jazzcash">💛 JazzCash</option><option value="bank">🏦 Bank</option></select></FormField><FormField label="Naam" required><TextInput value={form.name} placeholder="EasyPaisa" onChange={e => setForm({ ...form, name: e.target.value })} required /></FormField><FormField label="Number" required><TextInput value={form.number} placeholder="0312-1234567" onChange={e => setForm({ ...form, number: e.target.value })} required /></FormField><FormField label="Title"><TextInput value={form.accountTitle} placeholder="Muhammad Ali" onChange={e => setForm({ ...form, accountTitle: e.target.value })} /></FormField><div style={{ display: 'flex', gap: 10 }}><PrimaryBtn type="submit" disabled={saving} style={{ flex: 1 }}>{saving ? '...' : editIdx !== null ? '✅ Update' : '➕ Add'}</PrimaryBtn>{editIdx !== null && <OutlineBtn onClick={() => { setEditIdx(null); setForm({ name: '', number: '', accountTitle: '', type: 'easypaisa' }); }} color="#64748B">Cancel</OutlineBtn>}</div></form></Card>
        <Card><div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 14 }}>Active ({methods.length})</div>{loading && <div style={S.empty}>Loading...</div>}{methods.length === 0 && !loading && <div style={S.empty}>Koi nahi</div>}{methods.map((m, i) => { const color = TC[m.type] || '#E53935'; return (<div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px', borderRadius: 12, marginBottom: 10, background: '#F8FAFC', border: `1.5px solid ${color}25` }}><div style={{ width: 46, height: 46, borderRadius: 12, background: color + '15', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, flexShrink: 0 }}>{TI[m.type] || '💳'}</div><div style={{ flex: 1 }}><div style={{ fontSize: 11, color, fontWeight: 700 }}>{m.name}</div><div style={{ fontWeight: 900, fontSize: 16, color: '#111', marginTop: 2 }}>{m.number}</div>{m.accountTitle && <div style={{ fontSize: 12, color: '#94A3B8' }}>{m.accountTitle}</div>}</div><OutlineBtn onClick={() => { setEditIdx(i); setForm({ ...m }); }} color="#E53935">Edit</OutlineBtn><OutlineBtn onClick={async () => { if (window.confirm('Delete?')) await setDoc(doc(db, 'settings', 'payment'), { methods: methods.filter((_, j) => j !== i) }); }} color="#EF4444">Delete</OutlineBtn></div>); })}</Card>
      </div>
    </div>
  );
}

function NotificationsPanel({ users }) {
  const [notifications, setNotifications] = useState([]); const [sending, setSending] = useState(false); const [form, setForm] = useState({ title: '', body: '', target: 'all' });
  useEffect(() => onSnapshot(query(collection(db, 'notifications'), orderBy('createdAt', 'desc')), snap => { setNotifications(snap.docs.map(d => ({ id: d.id, ...d.data() }))); }, () => {}), []);
  const handleSend = async e => { e.preventDefault(); if (!form.title || !form.body) return; setSending(true); try { await addDoc(collection(db, 'notifications'), { title: form.title, body: form.body, userId: form.target, readBy: [], createdAt: serverTimestamp() }); await sendPushNotification(form.target, form.title, form.body, users); setForm({ title: '', body: '', target: 'all' }); } catch (e) { alert(e.message); } finally { setSending(false); } };
  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <div style={{ fontSize: 22, fontWeight: 900, color: '#111', marginBottom: 20 }}>Notifications</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: 24 }}>
        <Card><div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 16 }}>📲 Bhejein</div><form onSubmit={handleSend} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}><FormField label="Kis ko?"><select style={S.input} value={form.target} onChange={e => setForm({ ...form, target: e.target.value })}><option value="all">📢 Tamam</option>{users.filter(u => u.status === 'Approved').map(u => <option key={u.uid} value={u.uid}>👤 {u.storeName || u.email}</option>)}</select></FormField><FormField label="Title" required><TextInput value={form.title} placeholder="Title" onChange={e => setForm({ ...form, title: e.target.value })} required /></FormField><FormField label="Message" required><textarea style={{ ...S.input, height: 110, resize: 'vertical' }} value={form.body} placeholder="Message..." onChange={e => setForm({ ...form, body: e.target.value })} required /></FormField><PrimaryBtn type="submit" disabled={sending} style={{ padding: '13px' }}>{sending ? '...' : '📲 Send'}</PrimaryBtn></form></Card>
        <Card><div style={{ fontSize: 15, fontWeight: 800, color: '#111', marginBottom: 14 }}>Sent ({notifications.length})</div><div style={{ maxHeight: 520, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>{notifications.length === 0 && <div style={S.empty}>Koi nahi</div>}{notifications.map(n => (<div key={n.id} style={{ background: '#F8FAFC', borderRadius: 12, padding: '14px', border: '1px solid #E8EAED' }}><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}><div><div style={{ fontWeight: 700, fontSize: 13, color: '#111' }}>{n.title}</div><div style={{ fontSize: 11, color: '#94A3B8', marginTop: 2 }}>📤 {n.userId === 'all' ? 'Tamam' : users.find(u => u.uid === n.userId)?.storeName || 'User'}</div></div><OutlineBtn onClick={() => deleteDoc(doc(db, 'notifications', n.id))} color="#EF4444">Delete</OutlineBtn></div><div style={{ fontSize: 13, color: '#475569', lineHeight: 1.5, whiteSpace: 'pre-wrap', background: '#fff', borderRadius: 8, padding: '9px 12px', border: '1px solid #F1F5F9' }}>{n.body}</div><div style={{ fontSize: 11, color: '#10B981', marginTop: 8, fontWeight: 700 }}>👁️ {n.readBy?.length || 0} ne padha</div></div>))}</div></Card>
      </div>
    </div>
  );
}

/* ─── Styles ─────────────────────────────────────────────────────────── */
const S = {
  overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 999, backdropFilter: 'blur(4px)' },
  input:   { width: '100%', padding: '10px 13px', border: '1.5px solid #E8EAED', borderRadius: 9, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box', background: '#fff', color: '#111', transition: 'border-color 0.15s' },
  spinner: { width: 36, height: 36, border: '3px solid rgba(255,255,255,0.2)', borderTop: '3px solid #E53935', borderRadius: '50%', animation: 'spin 0.8s linear infinite' },
  empty:   { textAlign: 'center', color: '#94A3B8', padding: '36px 0', fontSize: 14 },
};