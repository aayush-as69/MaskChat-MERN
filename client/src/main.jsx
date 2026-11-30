import React, { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate, Link, useNavigate, useLocation } from 'react-router-dom';
import { api } from './api';
import { socket } from './socket';
import { MessageCircle, Users, CalendarDays, ShieldCheck, Settings, Search, Bell, Sun, Moon, LogOut, ArrowUpRight, Sparkles, LayoutDashboard, Send, Menu, X, ChevronRight, ShieldAlert, Check, LoaderCircle, MessageSquareText, Bot, FileCheck2 } from 'lucide-react';
import { Avatar, Brand, Notice, Skeleton } from './ui.jsx';
import './styles.css';

const Dashboard = lazy(() => import('./pages/Dashboard.jsx').then((m) => ({ default: m.Dashboard })));
const MatchingQueue = lazy(() => import('./pages/MatchingQueue.jsx').then((m) => ({ default: m.MatchingQueue })));
const GroupSessions = lazy(() => import('./pages/GroupSessions.jsx').then((m) => ({ default: m.GroupSessions })));
const OperationsDashboard = lazy(() => import('./pages/OperationsDashboard.jsx').then((m) => ({ default: m.OperationsDashboard })));
const Mentors = lazy(() => import('./pages/Mentors.jsx').then((m) => ({ default: m.Mentors })));
const Sessions = lazy(() => import('./pages/Sessions.jsx').then((m) => ({ default: m.Sessions })));
const Conversations = lazy(() => import('./pages/Conversations.jsx').then((m) => ({ default: m.Conversations })));
const Notifications = lazy(() => import('./pages/Notifications.jsx').then((m) => ({ default: m.Notifications })));
const AccountPage = lazy(() => import('./pages/AccountPage.jsx').then((m) => ({ default: m.AccountPage })));
const Moderation = lazy(() => import('./pages/Moderation.jsx').then((m) => ({ default: m.Moderation })));
const Forum = lazy(() => import('./pages/Forum.jsx').then((m) => ({ default: m.Forum })));
const MentorApplicationPage = lazy(() => import('./pages/MentorApplicationPage.jsx').then((m) => ({ default: m.MentorApplicationPage })));
const MentorReview = lazy(() => import('./pages/MentorReview.jsx').then((m) => ({ default: m.MentorReview })));
const AIStudyAssistant = lazy(() => import('./pages/AIStudyAssistant.jsx').then((m) => ({ default: m.AIStudyAssistant })));

class ErrorBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { console.error('UI error:', error); }
  render() { return this.state.failed ? <div className="loading-screen"><div className="brand-mark">m.</div><p>Something went wrong. <button className="btn btn-outline" onClick={()=>window.location.reload()}>Reload</button></p></div> : this.props.children; }
}

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState(() => localStorage.getItem('maskchat-theme') || 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('maskchat-theme', theme);
  }, [theme]);
  useEffect(() => {
    api.get('/api/v1/auth/me').then((r) => setUser(r.data.user)).catch(() => setUser(null)).finally(() => setLoading(false));
  }, []);
  const logout = async () => { try { socket.disconnect(); await api.post('/api/v1/auth/logout'); } finally { setUser(null); } };
  useEffect(() => { if (!user) socket.disconnect(); }, [user]);
  if (loading) return <div className="loading-screen"><div className="brand-mark">m.</div><LoaderCircle className="spin" size={22}/></div>;
  return <Suspense fallback={<div className="loading-screen"><p>Loading…</p></div>}><Routes>
    <Route path="/" element={user ? <Navigate to="/app" replace/> : <Landing theme={theme} setTheme={setTheme}/>}/>
    <Route path="/login" element={user ? <Navigate to="/app" replace/> : <AuthPage mode="login" onAuth={setUser}/>}/>
    <Route path="/forgot-password" element={<ForgotPassword/>}/>
    <Route path="/reset-password" element={<ResetPassword/>}/>
    <Route path="/register" element={user ? <Navigate to="/app" replace/> : <AuthPage mode="register" onAuth={setUser}/>}/>
    <Route path="/app/*" element={user ? <Shell user={user} onLogout={logout} theme={theme} setTheme={setTheme}/> : <Navigate to="/login" replace/>}/>
    <Route path="*" element={<Navigate to="/" replace/>}/>
  </Routes></Suspense>;
}

function useDemoConfig() {
  const [demo, setDemo] = useState({ enabled:false, accounts:[], sessionMinutes:120 });
  useEffect(() => { let alive = true; api.get('/api/v1/auth/demo').then((r) => { if (alive) setDemo(r.data); }).catch(() => {}); return () => { alive = false; }; }, []);
  return demo;
}

function Landing({ theme, setTheme }) {
  const demo = useDemoConfig();
  return <div className="landing">
    <header className="public-nav wrap"><Brand/><nav><a href="#how">How it works</a><a href="#safety">Your safety</a></nav><div className="nav-actions"><button className="icon-btn" aria-label="Toggle theme" onClick={()=>setTheme(theme==='dark'?'light':'dark')}>{theme==='dark'?<Sun size={18}/>:<Moon size={18}/>}</button><Link className="btn btn-quiet" to="/login">Sign in</Link><Link className="btn btn-primary" to="/register">Get started <ArrowUpRight size={16}/></Link></div></header>
    <main>
      <section className="hero wrap">
        <div className="hero-copy"><div className="eyebrow"><span className="pulse-dot"/> YOUR CAMPUS. YOUR COMMUNITY. YOUR SPACE.</div><h1>Some things are<br/>easier <em>when you're</em><br/><span>anonymous.</span></h1><p className="hero-lede">Real students. Real guidance. No pressure to have it all figured out. Find a peer mentor who gets it — without putting your identity on the line.</p><div className="hero-actions"><Link to="/register" className="btn btn-primary btn-lg">Find your mentor <ArrowUpRight size={18}/></Link>{demo.enabled && <Link to="/login#demo" className="btn btn-outline btn-lg">Try the demo</Link>}<a href="#how" className="btn btn-outline btn-lg">See how it works</a></div><div className="trust-row"><div className="avatar-stack"><Avatar name="Chai Coder"/><Avatar name="Logic Lynx"/><Avatar name="Campus Ninja"/></div><span>Built for students, by students</span><span className="trust-sep">·</span><ShieldCheck size={15}/><span>Privacy-first by design</span></div></div>
        <div className="hero-visual"><div className="visual-glow"/><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="float-card float-top"><div className="mini-icon teal"><Sparkles size={17}/></div><div><strong>A little less alone.</strong><small>One conversation can help.</small></div></div><div className="chat-preview"><div className="preview-head"><div className="live-indicator"/><span>YOUR PRIVATE SPACE</span><span className="lock-icon">⌑</span></div><div className="preview-person"><Avatar name="Chai Coder" size="lg"/><div><strong>Chai Coder</strong><small>Peer mentor · 3rd year</small></div><span className="online-pill">Available</span></div><div className="preview-rule"/><div className="bubble bubble-them">Hey! What are you working through today?</div><div className="bubble bubble-you">Honestly, DSA is making me feel stuck.</div><div className="bubble bubble-them">We've all been there. Let's take it one step at a time. 🌱</div><div className="preview-input">Contact details are blocked to protect you <Send size={15}/></div></div><div className="float-card float-bottom"><div className="mini-icon green"><ShieldCheck size={17}/></div><div><strong>Your identity stays yours.</strong><small>Choose what you share.</small></div></div></div>
      </section>
      <section className="stats-strip"><div className="wrap stats-inner"><div><strong>01</strong><span>Find your people</span></div><div><strong>02</strong><span>Talk it through</span></div><div><strong>03</strong><span>Move forward together</span></div><p>No judgment. Just progress.</p></div></section>
      <section id="how" className="section wrap"><div className="section-intro"><div className="eyebrow">HOW MASKCHAT WORKS</div><h2>Small steps. <em>Real support.</em></h2><p>You don't need a perfect question or a big problem. Just start where you are.</p></div><div className="feature-grid"><Feature n="01" icon={<Search/>} title="Find your match" text="Explore mentors by topic, expertise, and availability. Get matched with someone who understands your goals."/><Feature n="02" icon={<MessageCircle/>} title="Talk freely" text="Connect through private conversations with an anonymous display name. Share only what feels right."/><Feature n="03" icon={<Users/>} title="Grow together" text="Work through coursework, career choices, campus life, and everything in between at your own pace."/></div></section>
      <section id="safety" className="safety-section"><div className="wrap safety-grid"><div><div className="eyebrow"><ShieldCheck size={15}/> SAFETY ISN'T AN AFTERTHOUGHT</div><h2>Your story is yours<br/>to <em>tell.</em></h2><p>We designed MaskChat around a simple idea: asking for help should feel safe, not risky.</p><Link to="/register" className="text-link">Start on your terms <ArrowUpRight size={16}/></Link></div><div className="safety-list"><Safety title="Anonymous by default" text="Your public alias is separate from your account identity."/><Safety title="Tools to set boundaries" text="Block, report, and leave a conversation whenever you need to."/><Safety title="Campus-aware matching" text="Mentor discovery is scoped to your institution."/><Safety title="Human accountability" text="Reports are routed to authorized moderators for review."/></div></div></section>
      <section className="cta-section wrap"><div className="cta-card"><div className="eyebrow">YOU DON'T HAVE TO FIGURE IT OUT ALONE</div><h2>Start with a conversation.</h2><p>Your next step can be a small one.</p><Link to="/register" className="btn btn-primary btn-lg">Join MaskChat <ArrowUpRight size={18}/></Link><div className="cta-decoration">m.</div></div></section>
    </main><footer className="footer wrap"><Brand/><span>© {new Date().getFullYear()} MaskChat · A little more support, a little less pressure.</span><div><a href="#safety">Community safety</a><a href="#how">How it works</a></div></footer>
  </div>;
}

function Feature({ n, icon, title, text }) { return <article className="feature-card"><div className="feature-top"><span>{n}</span><div className="feature-icon">{icon}</div></div><h3>{title}</h3><p>{text}</p></article>; }

function Safety({ title, text }) { return <div className="safety-item"><div className="safety-check"><Check size={16}/></div><div><strong>{title}</strong><p>{text}</p></div></div>; }

function AuthPage({ mode, onAuth }) {
  const register = mode === 'register';
  const [form, setForm] = useState({ email:'', password:'', alias:'', institution:'', role:'student' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const navigate = useNavigate();
  const update = (e) => setForm({...form, [e.target.name]: e.target.value});
  const demo = useDemoConfig();
  const [sso,setSso]=useState(false);
  useEffect(()=>{api.get('/api/v1/auth/sso/status').then(r=>setSso(Boolean(r.data.enabled))).catch(()=>{});const q=new URLSearchParams(window.location.search).get('sso_error');if(q)setError(`Institution sign-in failed (${q.replace(/_/g,' ')}).`);},[]);
  const startDemo = async (role) => { setError(''); setBusy(true);
    try { const { data } = await api.post('/api/v1/auth/demo', { role }); onAuth(data.user); navigate('/app'); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const submit = async (e) => { e.preventDefault(); setError(''); setBusy(true);
    try {
      const path = register ? '/api/v1/auth/register' : '/api/v1/auth/login';
      const payload = register ? {...form, interests: []} : { email:form.email, password:form.password };
      const { data } = await api.post(path, payload); onAuth(data.user); navigate('/app');
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <div className="auth-layout"><div className="auth-side"><Brand/><div className="auth-art"><div className="auth-orbit"/><div className="auth-quote-mark">“</div><h2>You can be figuring it out<br/>and still <em>belong here.</em></h2><p>A little support goes a long way. Find a peer who gets it.</p><div className="auth-art-foot"><ShieldCheck size={16}/> Your identity. Your pace. Your choice.</div></div><div className="auth-footnote">MaskChat · Campus peer mentorship</div></div><div className="auth-main"><div className="auth-form-wrap"><Link to="/" className="back-link">← Back to home</Link><div className="eyebrow">{register?'MAKE SPACE FOR GROWTH':'WELCOME BACK'}</div><h1>{register?'Find your people.':'Good to see you.'}</h1><p className="muted">{register?'Create your account and take the first step.':'Sign in to continue where you left off.'}</p><form onSubmit={submit} className="auth-form">
    {register && <><label>Anonymous display name<input name="alias" value={form.alias} onChange={update} placeholder="e.g. Curious Panda" minLength="2" maxLength="40" required/></label><label>Your institution<input name="institution" value={form.institution} onChange={update} placeholder="e.g. Demo University" minLength="2" maxLength="120" required/></label><div className="auth-privacy"><ShieldCheck size={16}/><span>Every account starts as a student. You can apply for mentor status after signup; mentor access requires verification and approval.</span></div></>}
    <label>Institutional email<input type="email" name="email" value={form.email} onChange={update} placeholder="you@college.edu" autoComplete="email" required/></label><label>Password<input type="password" name="password" value={form.password} onChange={update} placeholder={register?'At least 10 characters':'Your password'} minLength={register?10:1} autoComplete={register?'new-password':'current-password'} required/></label>
    {error && <div className="form-error" role="alert"><ShieldAlert size={16}/>{error}</div>}
    <button className="btn btn-primary btn-full btn-lg" disabled={busy}>{busy?<><LoaderCircle size={17} className="spin"/> Please wait…</>:<>{register?'Create account':'Sign in'} <ArrowUpRight size={17}/></>}</button>
  </form>{sso&&<a className="btn btn-primary btn-full" href={`${api.defaults.baseURL}/api/v1/auth/sso/login`}>Sign in with your institution</a>}{!register && demo.enabled && <div className="demo-panel" id="demo"><div className="eyebrow">TRY IT WITHOUT AN ACCOUNT</div><p className="muted">Explore MaskChat with a shared demo account (session lasts about {demo.sessionMinutes} minutes).</p><div className="demo-actions">{demo.accounts.map((a) => <button type="button" key={a.key} className="btn btn-outline demo-btn" disabled={busy} onClick={() => startDemo(a.key)}><strong>Explore as {a.label.toLowerCase()}</strong><small>{a.description}</small></button>)}</div></div>}<div className="auth-switch">{!register&&<><Link to="/forgot-password">Forgot password?</Link> · </>}{register?'Already have an account?':'New to MaskChat?'} <Link to={register?'/login':'/register'}>{register?'Sign in':'Create an account'}</Link></div><div className="auth-privacy"><ShieldCheck size={16}/><span>We keep your account identity separate from your public chat alias.</span></div></div></div></div>;
}

function Shell({ user, onLogout, theme, setTheme }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const nav = [
    { to:'/app', label:'Overview', icon:LayoutDashboard, end:true },
    { to:'/app/mentors', label:'Find a mentor', icon:Users },
    { to:'/app/matching', label:'Smart match queue', icon:Search },
    { to:'/app/groups', label:'Group sessions', icon:CalendarDays },
    { to:'/app/sessions', label:'My sessions', icon:CalendarDays },
    { to:'/app/conversations', label:'Messages', icon:MessageCircle },
    { to:'/app/notifications', label:'Notifications', icon:Bell },
    { to:'/app/forum', label:'Community forum', icon:MessageSquareText },
    { to:'/app/mentor-application', label:'Become a mentor', icon:FileCheck2 },
    { to:'/app/ai', label:'AI study assistant', icon:Bot },
    { to:'/app/account', label:'Account & privacy', icon:Settings }
  ];
  if (['moderator','admin'].includes(user.role)) nav.push({to:'/app/moderation',label:'Moderation',icon:ShieldCheck});
  if (['admin','institution_admin'].includes(user.role)) nav.push({to:'/app/mentor-review',label:'Mentor approvals',icon:FileCheck2});
  if (user.role === 'admin') nav.push({to:'/app/ops',label:'Operations & alerts',icon:ShieldAlert});
  return <div className="app-shell">
    <aside className={`sidebar ${mobileOpen?'sidebar-open':''}`}><div className="sidebar-brand"><Brand/>{mobileOpen&&<button className="icon-btn mobile-close" onClick={()=>setMobileOpen(false)}><X/></button>}</div><div className="workspace-label">YOUR SPACE</div><nav className="side-nav">{nav.map((item)=>{const active=item.end?location.pathname==='/app':location.pathname.startsWith(item.to);return <Link key={item.to} to={item.to} onClick={()=>setMobileOpen(false)} className={`side-link ${active?'active':''}`}><item.icon size={18}/><span>{item.label}</span>{item.label==='Messages'&&<span className="side-arrow"><ChevronRight size={15}/></span>}</Link>})}</nav><div className="sidebar-bottom"><div className="privacy-note"><ShieldCheck size={17}/><div><strong>Your space, your rules.</strong><span>You're in control of what you share.</span></div></div><div className="user-mini"><Avatar name={user.alias}/><div className="user-mini-info"><strong>{user.alias}</strong><span>{user.role==='mentor'?'Peer mentor':user.role==='student'?'Student':user.role}</span></div><button className="icon-btn tiny" onClick={onLogout} title="Sign out"><LogOut size={16}/></button></div></div></aside>
    {mobileOpen&&<button className="mobile-backdrop" aria-label="Close menu" onClick={()=>setMobileOpen(false)}/>}
    <a href="#main-content" className="skip-link">Skip to content</a><main className="app-main" id="main-content" tabIndex={-1}><header className="app-topbar"><button className="icon-btn mobile-menu" aria-label="Open menu" onClick={()=>setMobileOpen(true)}><Menu size={20}/></button><div className="breadcrumb">Your space <span>/</span> <strong>{nav.find(n=>n.end?location.pathname==='/app':location.pathname.startsWith(n.to))?.label||'Overview'}</strong></div><div className="topbar-actions"><span className="secure-label"><span className="pulse-dot"/> Private session</span><button className="icon-btn" aria-label="Toggle theme" onClick={()=>setTheme(theme==='dark'?'light':'dark')}>{theme==='dark'?<Sun size={18}/>:<Moon size={18}/>}</button><div className="topbar-avatar"><Avatar name={user.alias}/></div></div></header><div className="app-content">{user.isDemo && <div className="demo-banner" role="status"><Sparkles size={16}/><span><strong>Demo account.</strong> It is shared with other visitors, so don't enter personal information. Reports, mentor applications and the AI assistant are turned off.</span></div>}<ErrorBoundary><Suspense fallback={<Skeleton/>}><Routes>
      <Route index element={<Dashboard user={user}/>}/><Route path="mentors" element={<Mentors user={user}/>}/><Route path="matching" element={<MatchingQueue user={user}/>}/><Route path="groups" element={<GroupSessions user={user}/>}/><Route path="ops" element={user.role==='admin'?<OperationsDashboard/>:<Navigate to="/app" replace/>}/><Route path="sessions" element={<Sessions user={user}/>}/><Route path="conversations" element={<Conversations user={user}/>}/><Route path="notifications" element={<Notifications/>}/><Route path="forum" element={<Forum user={user}/>}/><Route path="mentor-application" element={<MentorApplicationPage user={user}/>}/><Route path="ai" element={<AIStudyAssistant/>}/><Route path="account" element={<AccountPage onDeleted={onLogout}/>}/><Route path="mentor-review" element={['admin','institution_admin'].includes(user.role)?<MentorReview/>:<Navigate to="/app" replace/>}/><Route path="moderation" element={['moderator','admin'].includes(user.role)?<Moderation/>:<Navigate to="/app" replace/>}/><Route path="*" element={<Navigate to="/app" replace/>}/>
    </Routes></Suspense></ErrorBoundary></div></main>
  </div>;
}

function ForgotPassword() {
  const [email,setEmail]=useState(''),[msg,setMsg]=useState(''),[error,setError]=useState('');
  const submit=async(e)=>{e.preventDefault();setError('');try{const {data}=await api.post('/api/v1/auth/forgot-password',{email});setMsg(data.message);}catch(err){setError(err.message);}};
  return <div className="auth-layout"><div className="auth-main"><div className="auth-form-wrap"><Link to="/login" className="back-link">← Back to sign in</Link><h1>Reset your password</h1><form onSubmit={submit} className="auth-form"><label>Institutional email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required/></label>{error&&<div className="form-error" role="alert">{error}</div>}{msg&&<Notice kind="success">{msg}</Notice>}<button className="btn btn-primary btn-full">Send reset link</button></form></div></div></div>;
}

function ResetPassword() {
  const token=new URLSearchParams(useLocation().search).get('token')||'';const navigate=useNavigate();
  const [password,setPassword]=useState(''),[error,setError]=useState(''),[done,setDone]=useState(false);
  const submit=async(e)=>{e.preventDefault();setError('');try{await api.post('/api/v1/auth/reset-password',{token,password});setDone(true);setTimeout(()=>navigate('/login'),1500);}catch(err){setError(err.message);}};
  return <div className="auth-layout"><div className="auth-main"><div className="auth-form-wrap"><h1>Choose a new password</h1><form onSubmit={submit} className="auth-form"><label>New password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} minLength={10} autoComplete="new-password" required/></label>{error&&<div className="form-error" role="alert">{error}</div>}{done&&<Notice kind="success">Password updated. Redirecting to sign in…</Notice>}<button className="btn btn-primary btn-full" disabled={!token}>Update password</button></form></div></div></div>;
}

function main() { createRoot(document.getElementById('root')).render(<React.StrictMode><BrowserRouter><App/></BrowserRouter></React.StrictMode>); }
main();
