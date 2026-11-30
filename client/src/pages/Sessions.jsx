import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { MessageCircle, CalendarDays, Clock3, Plus } from 'lucide-react';
import { Avatar, PageHeading, Notice, Skeleton, Empty } from '../ui.jsx';

export function Sessions({ user }) {
  const [sessions,setSessions]=useState([]),[error,setError]=useState(''),[loading,setLoading]=useState(true);
  const load=()=>api.get('/api/v1/sessions').then(r=>setSessions(r.data.sessions)).catch(e=>setError(e.message)).finally(()=>setLoading(false));
  useEffect(()=>{load();},[]);
  const change=async(id,status)=>{setError('');try{await api.patch(`/api/v1/sessions/${id}/status`,{status});await load();}catch(e){setError(e.message);}};
  const rate=async(id,rating)=>{setError('');try{await api.post(`/api/v1/sessions/${id}/rating`,{rating});await load();}catch(e){setError(e.message);}};
  const allowed=(s)=>{const isMentor=String(s.mentor?._id||s.mentor)===user.id; if(s.format==='group'&&s.status!=='requested')return []; if(s.status==='requested')return isMentor?['accepted','declined']:['cancelled'];if(s.status==='accepted')return isMentor?['active','cancelled']:['cancelled'];if(s.status==='active')return ['completed','cancelled'];return [];};
  return <><PageHeading eyebrow="YOUR JOURNEY" title="My sessions." subtitle="Keep track of requests, conversations, and the steps you're taking." action={<Link to="/app/mentors" className="btn btn-primary"><Plus size={17}/> New request</Link>}/>{error&&<Notice kind="error">{error}</Notice>}
    {loading?<Skeleton/>:sessions.length===0?<Empty icon={<CalendarDays/>} title="No sessions yet" text="Find a peer mentor when you're ready. Your requests and upcoming sessions will appear here." action={<Link to="/app/mentors" className="btn btn-primary">Find a mentor</Link>}/>:<div className="panel session-page-list">{sessions.map(s=><div className="session-detail" key={s._id}><div className="session-detail-avatar"><Avatar name={String(s.mentor?._id||s.mentor)===user.id?s.student?.alias:s.mentor?.alias||'Peer'} size="lg"/></div><div className="session-detail-info"><div className="session-detail-meta"><span className={`status status-${s.status}`}>{s.status}</span><span>{new Date(s.createdAt).toLocaleDateString()}</span></div><h3>{s.topic}</h3><p>With {String(s.mentor?._id||s.mentor)===user.id?s.student?.alias:s.mentor?.alias||'your peer'} · {s.format} session</p>{s.scheduledAt&&<p className="schedule-info"><Clock3 size={14}/>{new Date(s.scheduledAt).toLocaleString()}</p>}</div><div className="session-actions">{allowed(s).map(st=><button key={st} className={`btn ${['declined','cancelled'].includes(st)?'btn-quiet':'btn-outline'}`} onClick={()=>change(s._id,st)}>{st[0].toUpperCase()+st.slice(1)}</button>)}{s.status==='accepted'&&<Link to="/app/conversations" className="btn btn-primary">Open chat <MessageCircle size={15}/></Link>}{s.status==='completed'&&s.format==='individual'&&String(s.student?._id||s.student)===user.id&&(s.rated?<span className="muted">Thanks for rating</span>:<select aria-label="Rate this session" defaultValue="" onChange={e=>rate(s._id,Number(e.target.value))}><option value="" disabled>Rate session…</option>{[5,4,3,2,1].map(n=><option key={n} value={n}>{'★'.repeat(n)}</option>)}</select>)}</div></div>)}</div>}
  </>;
}
