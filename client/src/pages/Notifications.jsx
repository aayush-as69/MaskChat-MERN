import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Bell } from 'lucide-react';
import { PageHeading, Notice, Empty } from '../ui.jsx';

export function Notifications() {
  const [items,setItems]=useState([]),[error,setError]=useState('');
  useEffect(()=>{api.get('/api/v1/notifications').then(r=>setItems(r.data.notifications)).catch(e=>setError(e.message));},[]);
  const markAll=async()=>{try{await api.post('/api/v1/notifications/read-all');setItems(list=>list.map(n=>({...n,readAt:n.readAt||new Date().toISOString()})));}catch(e){setError(e.message);}};
  const markOne=async(n)=>{if(n.readAt)return;try{await api.patch(`/api/v1/notifications/${n._id}/read`);setItems(list=>list.map(x=>x._id===n._id?{...x,readAt:new Date().toISOString()}:x));}catch(e){setError(e.message);}};
  const unread=items.filter(n=>!n.readAt).length;
  return <><PageHeading eyebrow="STAY IN THE LOOP" title="Notifications." subtitle="Updates about your mentorship requests and sessions." action={unread>0&&<button className="btn btn-outline" onClick={markAll}>Mark all read ({unread})</button>}/>{error&&<Notice kind="error">{error}</Notice>}<div className="panel notification-panel">{items.length===0?<Empty icon={<Bell/>} title="All quiet for now" text="When something changes in your sessions, you'll find it here."/>:items.map(n=><div className="notification-row" key={n._id} onClick={()=>markOne(n)} role="button" tabIndex={0} onKeyDown={e=>{if(e.key==='Enter')markOne(n);}}><div className="notification-icon"><Bell size={18}/></div><div><strong>{n.message}</strong><span>{new Date(n.createdAt).toLocaleString()}</span></div>{!n.readAt&&<span className="unread-dot"/>}</div>)}</div></>;
}
