import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { MessageCircle, Users, CalendarDays, ShieldCheck, Bell, ArrowUpRight, Sparkles, Plus, ChevronRight } from 'lucide-react';
import { PageHeading, Notice, Stat, Starter, Skeleton, Empty, SessionRow } from '../ui.jsx';
import { Notifications } from './Notifications.jsx';

export function Dashboard({ user }) {
  const [data,setData]=useState(null),[error,setError]=useState('');
  useEffect(()=>{api.get('/api/v1/dashboard').then(r=>setData(r.data)).catch(e=>setError(e.message));},[]);
  return <><PageHeading eyebrow="YOUR CAMPUS, YOUR COMMUNITY" title={<>Hey, {user.alias.split(' ')[0]} <span className="wave">✳</span></>} subtitle="You don't have to figure everything out alone." action={<Link className="btn btn-primary" to="/app/mentors"><Plus size={17}/> Find a mentor</Link>}/>
    {error&&<Notice kind="error">{error}</Notice>}
    <div className="welcome-banner"><div className="welcome-copy"><div className="welcome-label"><Sparkles size={15}/> A NOTE FOR YOU</div><h2>Progress doesn't have to be<br/><em>loud to be real.</em></h2><p>Ask the question. Start the conversation. Take it one step at a time.</p><Link to="/app/mentors" className="text-link">Explore mentors <ArrowUpRight size={16}/></Link></div><div className="welcome-art"><div className="welcome-circle circle-a"/><div className="welcome-circle circle-b"/><div className="welcome-star">✳</div><div className="welcome-orb"><MessageCircle size={35}/></div><span className="welcome-caption">one step at a time</span></div></div>
    <div className="stat-grid"><Stat icon={<Users/>} label="Available mentors" value={data?data.availableMentors:'—'} detail="Ready to connect"/><Stat icon={<CalendarDays/>} label="Your sessions" value={data?data.sessions.length:'—'} detail="Requests and sessions"/><Stat icon={<Bell/>} label="Notifications" value={data?(data.unreadNotifications??data.notifications.filter(n=>!n.readAt).length):'—'} detail="Updates for you"/></div>
    <div className="dashboard-grid"><section className="panel"><div className="panel-head"><div><h3>Recent sessions</h3><p>Your mentorship journey, at a glance.</p></div><Link to="/app/sessions" className="text-link small">View all <ChevronRight size={15}/></Link></div>{!data?<Skeleton/>:data.sessions.length===0?<Empty icon={<CalendarDays/>} title="Your next chapter starts here" text="Request a mentor and your sessions will show up here." action={<Link className="btn btn-outline" to="/app/mentors">Browse mentors</Link>}/>:<div className="session-list">{data.sessions.slice(0,4).map(s=><SessionRow key={s._id} session={s} user={user}/>)}</div>}</section>
      <section className="panel"><div className="panel-head"><div><h3>A good place to start</h3><p>Small things that can make a difference.</p></div><Sparkles size={18} className="muted-icon"/></div><div className="starter-list"><Starter n="01" title="Be specific, not perfect" text="You don't need the right words to ask for help."/><Starter n="02" title="Set your own boundaries" text="Share only what feels comfortable to you."/><Starter n="03" title="Keep the door open" text="One conversation can lead to a useful next step."/></div><div className="panel-foot"><ShieldCheck size={16}/> Anonymous display names help keep the focus on the conversation.</div></section></div>
  </>;
}
