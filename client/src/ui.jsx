import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

export const topics = ['Data Structures', 'Operating Systems', 'DBMS', 'Web Development', 'Placement Prep', 'Computer Networks', 'Python', 'Java', 'Machine Learning', 'UI/UX Design'];

export const initials = (value='MC') => value.split(' ').map((s) => s[0]).join('').slice(0,2).toUpperCase();

export function useDebounced(value, ms=350) { const [v,setV]=useState(value); useEffect(()=>{const t=setTimeout(()=>setV(value),ms);return()=>clearTimeout(t);},[value,ms]); return v; }

export function Avatar({ name, size='md' }) { return <div className={`avatar avatar-${size}`} aria-hidden="true">{initials(name)}</div>; }

export function Brand({ light=false }) { return <Link to="/" className={`brand ${light?'brand-light':''}`}><span className="brand-mark">m.</span><span>maskchat</span></Link>; }

export function PageHeading({ eyebrow, title, subtitle, action }) { return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1>{subtitle&&<p>{subtitle}</p>}</div>{action}</div>; }

export function Notice({ children, kind='info' }) { return <div className={`notice notice-${kind}`}>{children}</div>; }

export function Stat({ icon,label,value,detail }) { return <div className="stat-card"><div className="stat-icon">{icon}</div><span className="stat-label">{label}</span><strong className="stat-value">{value}</strong><span className="stat-detail">{detail}</span></div>; }

export function Starter({ n,title,text }) { return <div className="starter"><span>{n}</span><div><strong>{title}</strong><p>{text}</p></div><ChevronRight size={16}/></div>; }

export function Skeleton() { return <div className="skeleton-list"><div/><div/><div/></div>; }

export function Empty({ icon,title,text,action }) { return <div className="empty-state"><div className="empty-icon">{icon}</div><h3>{title}</h3><p>{text}</p>{action}</div>; }

export function SessionRow({ session, user }) { const isMentor=String(session.mentor?._id||session.mentor)===user.id; const other=isMentor?session.student:session.mentor; return <div className="session-row"><Avatar name={other?.alias||'Peer'}/><div className="session-row-main"><strong>{other?.alias||'Peer session'}</strong><span>{session.topic}</span></div><span className={`status status-${session.status}`}>{session.status}</span><span className="session-date">{new Date(session.updatedAt||session.createdAt).toLocaleDateString()}</span></div>; }
